import { z } from 'zod';

import type { GoogleAccessTokenProvider } from './auth.js';
import {
  categorizeGoogleApiFailure,
  GoogleApiError,
  isRetryableGoogleApiFailure,
  readGoogleApiErrorReasons,
} from './google-api-error.js';
import {
  readSourceTitle,
  type SourceStructuralElement,
  type SourceTitleFacts,
} from '../titles/source-title.js';

const DOCS_API_BASE_URL = 'https://docs.googleapis.com/v1';
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/u;
/*
 * The body is read for the paragraph style and text of each block, which is
 * what the title report is built from; tables and a table of contents are
 * asked only whether they are there.
 */
const PARAGRAPH_FIELDS =
  'paragraph(paragraphStyle(namedStyleType,headingId),elements(textRun(content),inlineObjectElement(inlineObjectId)))';
/*
 * Two levels of tables are read, a table inside a table cell included: a
 * one-cell table used as a frame holds headings like any page. A field mask
 * cannot recurse, and a third level has not been seen.
 */
const CELL_FIELDS = `tableRows(tableCells(content(${PARAGRAPH_FIELDS},table(tableRows(tableCells(content(${PARAGRAPH_FIELDS})))))))`;
const BODY_FIELDS = `body(content(${PARAGRAPH_FIELDS},table(columns,${CELL_FIELDS}),tableOfContents(content(startIndex))))`;
const DOCUMENT_FIELDS = `tabs(tabProperties(tabId),documentTab(inlineObjects,positionedObjects,${BODY_FIELDS}),childTabs(tabProperties(tabId)))`;
/*
 * What a document's header is read from (ADR-061): the text a reader sees,
 * a chip's included, of the first tab's paragraphs and of its tables.
 */
const OPENING_PARAGRAPH_FIELDS =
  'paragraph(paragraphStyle(namedStyleType),elements(textRun(content),inlineObjectElement(inlineObjectId),person(personProperties(name,email)),dropdown(dropdownProperties(displayValue))))';
const OPENING_FIELDS = `tabs(tabProperties(tabId),documentTab(body(content(${OPENING_PARAGRAPH_FIELDS},table(tableRows(tableCells(content(${OPENING_PARAGRAPH_FIELDS}))))))))`;

type Sleep = (milliseconds: number) => Promise<void>;

const embeddedObjectSchema = z
  .object({
    embeddedDrawingProperties: z.object({}).passthrough().optional(),
    imageProperties: z.object({}).passthrough().optional(),
  })
  .passthrough();

const inlineObjectSchema = z
  .object({
    objectId: z.string().optional(),
    inlineObjectProperties: z
      .object({ embeddedObject: embeddedObjectSchema.optional() })
      .passthrough()
      .optional(),
  })
  .passthrough();

const positionedObjectSchema = z
  .object({
    objectId: z.string().optional(),
    positionedObjectProperties: z
      .object({ embeddedObject: embeddedObjectSchema.optional() })
      .passthrough()
      .optional(),
  })
  .passthrough();

const paragraphSchema = z
  .object({
    paragraphStyle: z
      .object({
        namedStyleType: z.string().optional(),
        headingId: z.string().optional(),
      })
      .passthrough()
      .optional(),
    elements: z
      .array(
        z
          .object({
            textRun: z
              .object({ content: z.string().optional() })
              .passthrough()
              .optional(),
            inlineObjectElement: z
              .object({ inlineObjectId: z.string().optional() })
              .passthrough()
              .optional(),
            person: z
              .object({
                personProperties: z
                  .object({
                    name: z.string().optional(),
                    email: z.string().optional(),
                  })
                  .optional(),
              })
              .optional(),
            dropdown: z
              .object({
                dropdownProperties: z
                  .object({ displayValue: z.string().optional() })
                  .optional(),
              })
              .optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

interface StructuralElement {
  paragraph?: z.infer<typeof paragraphSchema> | undefined;
  table?:
    | {
        tableRows?:
          | Array<{
              tableCells?:
                | Array<{ content?: StructuralElement[] | undefined }>
                | undefined;
            }>
          | undefined;
      }
    | undefined;
  tableOfContents?: object | undefined;
}

const structuralElementSchema: z.ZodType<StructuralElement> = z.lazy(() =>
  z
    .object({
      paragraph: paragraphSchema.optional(),
      table: z
        .object({
          tableRows: z
            .array(
              z
                .object({
                  tableCells: z
                    .array(
                      z
                        .object({
                          content: z.array(structuralElementSchema).optional(),
                        })
                        .passthrough(),
                    )
                    .optional(),
                })
                .passthrough(),
            )
            .optional(),
        })
        .passthrough()
        .optional(),
      tableOfContents: z.object({}).passthrough().optional(),
    })
    .passthrough(),
);

const tabSchema = z
  .object({
    tabProperties: z.object({ tabId: z.string().min(1) }).passthrough(),
    documentTab: z
      .object({
        inlineObjects: z.record(z.string(), inlineObjectSchema).optional(),
        positionedObjects: z
          .record(z.string(), positionedObjectSchema)
          .optional(),
        body: z
          .object({
            content: z.array(structuralElementSchema).optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
    childTabs: z
      .array(
        z.object({
          tabProperties: z.object({ tabId: z.string().min(1) }).passthrough(),
        }),
      )
      .optional(),
  })
  .passthrough();

const documentResponseSchema = z.object({
  tabs: z.array(tabSchema).min(1),
});

export interface GoogleDocumentStructure {
  hasEmbeddedDrawings: boolean;
  hasImages: boolean;
  inlineObjectCount: number;
  positionedObjectCount: number;
  tabCount: number;
  /** How the first tab opens, for the title report. */
  titleFacts?: SourceTitleFacts;
}

export interface GoogleDocsClientOptions {
  accessTokenProvider: GoogleAccessTokenProvider;
  maxRetries: number;
  timeoutMilliseconds: number;
  fetchImplementation?: typeof fetch;
  sleep?: Sleep;
  baseUrl?: string;
}

export class GoogleDocsClient {
  private readonly fetchImplementation: typeof fetch;
  private readonly sleep: Sleep;
  private readonly baseUrl: string;

  constructor(private readonly options: GoogleDocsClientOptions) {
    this.fetchImplementation = options.fetchImplementation ?? fetch;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise((resolve) => {
          setTimeout(resolve, milliseconds);
        }));
    this.baseUrl = options.baseUrl ?? DOCS_API_BASE_URL;
  }

  /**
   * The first tab's blocks, for a header the site has no text to read it
   * from. A request of its own: it reads chips, which nothing published
   * needs, so a change in how Google names them cannot stop a document. It is
   * tried twice at most, since a report waits for it.
   */
  async readOpening(
    fileId: string,
  ): Promise<readonly SourceStructuralElement[]> {
    const { parsed } = await this.readDocument(
      fileId,
      OPENING_FIELDS,
      Math.min(this.options.maxRetries, 1),
    );
    return parsed.tabs[0]?.documentTab?.body?.content ?? [];
  }

  async inspectDocument(fileId: string): Promise<GoogleDocumentStructure> {
    const { parsed, response } = await this.readDocument(
      fileId,
      DOCUMENT_FIELDS,
    );

    if (parsed.tabs.some((tab) => (tab.childTabs?.length ?? 0) > 0)) {
      throw new GoogleApiError(
        'Nested Google Docs tabs are not supported by this converter version.',
        'invalid_response',
        response.status,
        this.safeRequestId(response),
        { fileId },
      );
    }

    let inlineObjectCount = 0;
    let positionedObjectCount = 0;
    let hasEmbeddedDrawings = false;
    let hasImages = false;
    for (const tab of parsed.tabs) {
      const inlineObjects = Object.values(tab.documentTab?.inlineObjects ?? {});
      const positionedObjects = Object.values(
        tab.documentTab?.positionedObjects ?? {},
      );
      inlineObjectCount += inlineObjects.length;
      positionedObjectCount += positionedObjects.length;
      for (const embeddedObject of [
        ...inlineObjects.map(
          (object) => object.inlineObjectProperties?.embeddedObject,
        ),
        ...positionedObjects.map(
          (object) => object.positionedObjectProperties?.embeddedObject,
        ),
      ]) {
        hasEmbeddedDrawings ||= Boolean(
          embeddedObject?.embeddedDrawingProperties,
        );
        hasImages ||= Boolean(embeddedObject?.imageProperties);
      }
    }

    return {
      hasEmbeddedDrawings,
      hasImages,
      inlineObjectCount,
      positionedObjectCount,
      tabCount: parsed.tabs.length,
      titleFacts: readSourceTitle(
        parsed.tabs[0]?.documentTab?.body?.content ?? [],
        parsed.tabs.map((tab) => ({
          tabId: tab.tabProperties.tabId,
          content: tab.documentTab?.body?.content ?? [],
        })),
      ),
    };
  }

  private async readDocument(
    fileId: string,
    fields: string,
    maxRetries = this.options.maxRetries,
  ): Promise<{
    parsed: z.infer<typeof documentResponseSchema>;
    response: Response;
  }> {
    const url = new URL(
      `${this.baseUrl}/documents/${encodeURIComponent(fileId)}`,
    );
    url.searchParams.set('includeTabsContent', 'true');
    url.searchParams.set('fields', fields);
    const response = await this.request(url, fileId, maxRetries);
    try {
      return {
        parsed: documentResponseSchema.parse(await response.json()),
        response,
      };
    } catch (error: unknown) {
      throw new GoogleApiError(
        'Google Docs API returned an invalid structural response.',
        'invalid_response',
        response.status,
        this.safeRequestId(response),
        { cause: error, fileId },
      );
    }
  }

  private async request(
    url: URL,
    fileId: string,
    maxRetries: number,
  ): Promise<Response> {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let response: Response;
      try {
        const accessToken =
          await this.options.accessTokenProvider.getAccessToken();
        response = await this.fetchImplementation(url, {
          headers: {
            authorization: `Bearer ${accessToken}`,
            accept: 'application/json',
          },
          signal: AbortSignal.timeout(this.options.timeoutMilliseconds),
        });
      } catch (error: unknown) {
        if (attempt < maxRetries) {
          await this.sleep(this.retryDelayMilliseconds(attempt));
          continue;
        }
        throw new GoogleApiError(
          'Google Docs API network request failed.',
          'network',
          undefined,
          'unavailable',
          { cause: error, fileId },
        );
      }

      if (!response.ok) {
        const reasons = await readGoogleApiErrorReasons(response);
        if (
          isRetryableGoogleApiFailure(response.status, reasons) &&
          attempt < maxRetries
        ) {
          await this.sleep(
            this.retryDelayMilliseconds(
              attempt,
              response.headers.get('retry-after'),
            ),
          );
          continue;
        }
        throw new GoogleApiError(
          `Google Docs API request failed with status ${response.status}.`,
          categorizeGoogleApiFailure(response.status, reasons),
          response.status,
          this.safeRequestId(response),
          { reasons, fileId },
        );
      }
      return response;
    }

    throw new GoogleApiError(
      'Google Docs API retry loop terminated unexpectedly.',
      'invalid_response',
      undefined,
      'unavailable',
    );
  }

  private retryDelayMilliseconds(
    attempt: number,
    retryAfter: string | null = null,
  ): number {
    const retryAfterSeconds =
      retryAfter && /^\d+$/u.test(retryAfter)
        ? Number.parseInt(retryAfter, 10)
        : undefined;
    return retryAfterSeconds === undefined
      ? Math.min(250 * 2 ** attempt, 10_000)
      : Math.min(retryAfterSeconds * 1_000, 30_000);
  }

  private safeRequestId(response: Response): string {
    const requestId = response.headers.get('x-request-id');
    return requestId && SAFE_REQUEST_ID.test(requestId)
      ? requestId
      : 'unavailable';
  }
}
