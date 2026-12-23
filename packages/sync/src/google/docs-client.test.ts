import { describe, expect, it } from 'vitest';

import { StaticGoogleAccessTokenProvider } from './auth.js';
import { GoogleDocsClient } from './docs-client.js';
import { describeGoogleApiError, GoogleApiError } from './google-api-error.js';

interface CapturedRequest {
  headers: Headers;
  url: URL;
}

function createClient(
  response: Response,
  capturedRequests: CapturedRequest[] = [],
): GoogleDocsClient {
  return new GoogleDocsClient({
    accessTokenProvider: new StaticGoogleAccessTokenProvider('secret-token'),
    maxRetries: 0,
    timeoutMilliseconds: 1_000,
    fetchImplementation: async (input, init) => {
      capturedRequests.push({
        headers: new Headers(init?.headers),
        url: new URL(input instanceof URL ? input : input.toString()),
      });
      return response;
    },
    baseUrl: 'https://example.invalid/docs/v1',
  });
}

function errorInfoBody(status: number, reason: string): unknown {
  return {
    error: {
      code: status,
      message: 'Private Title in projects/private',
      status: status === 429 ? 'RESOURCE_EXHAUSTED' : 'PERMISSION_DENIED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
          reason,
          domain: 'googleapis.com',
          metadata: { consumer: 'projects/private' },
        },
        {
          '@type': 'type.googleapis.com/google.rpc.Help',
          links: [{ url: 'https://example.invalid/private' }],
        },
      ],
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': 'safe-request-id',
    },
  });
}

describe('Google Docs structural client', () => {
  it('inspects every top-level tab and reads only styles and text of the body', async () => {
    const capturedRequests: CapturedRequest[] = [];
    const result = await createClient(
      jsonResponse({
        tabs: [
          {
            tabProperties: { tabId: 'first' },
            documentTab: {
              inlineObjects: {
                drawing: {
                  objectId: 'drawing',
                  inlineObjectProperties: {
                    embeddedObject: { embeddedDrawingProperties: {} },
                  },
                },
              },
            },
          },
          {
            tabProperties: { tabId: 'second' },
            documentTab: {
              positionedObjects: {
                image: {
                  objectId: 'image',
                  positionedObjectProperties: {
                    embeddedObject: { imageProperties: {} },
                  },
                },
              },
            },
          },
        ],
      }),
      capturedRequests,
    ).inspectDocument('doc-id');

    expect(result).toEqual({
      hasEmbeddedDrawings: true,
      hasImages: true,
      inlineObjectCount: 1,
      positionedObjectCount: 1,
      tabCount: 2,
      titleFacts: {
        version: 4,
        firstBlocks: [],
        titleCount: 0,
        heading1Count: 0,
        titles: [],
        mixedScriptHeadings: [],
        skippedHeadings: [],
        repeatedHeadings: [],
      },
    });
    expect(
      capturedRequests[0]?.url.searchParams.get('includeTabsContent'),
    ).toBe('true');
    // The title report needs a paragraph's style and text, and nothing of its
    // formatting: the export already carries the body itself.
    const fields = capturedRequests[0]?.url.searchParams.get('fields') ?? '';
    expect(fields).toContain('paragraphStyle(namedStyleType,headingId)');
    expect(fields).toContain('textRun(content)');
    expect(fields).not.toContain('textStyle');
    expect(capturedRequests[0]?.headers.get('authorization')).toBe(
      'Bearer secret-token',
    );
  });

  it('reads how the first tab opens, chips included, for a header', async () => {
    const capturedRequests: CapturedRequest[] = [];
    const content = [
      {
        paragraph: {
          paragraphStyle: { namedStyleType: 'NORMAL_TEXT' },
          elements: [
            { textRun: { content: 'Owner: ' } },
            { person: { personProperties: { name: 'Kim' } } },
            { dropdown: { dropdownProperties: { displayValue: 'Active' } } },
          ],
        },
      },
    ];
    const client = createClient(
      jsonResponse({
        tabs: [
          {
            tabProperties: { tabId: 'first' },
            documentTab: { body: { content } },
            // A nested tab stops a conversion, not this.
            childTabs: [{ tabProperties: { tabId: 'nested' } }],
          },
          { tabProperties: { tabId: 'second' } },
        ],
      }),
      capturedRequests,
    );

    await expect(client.readOpening('doc-id')).resolves.toEqual(content);
    const { searchParams } = capturedRequests[0]?.url ?? new URL('about:blank');
    expect(searchParams.get('includeTabsContent')).toBe('true');
    expect(searchParams.get('fields')).toContain(
      'person(personProperties(name,email))',
    );
  });

  it('tries an opening twice at most, whatever a document is allowed', async () => {
    let requests = 0;
    const client = new GoogleDocsClient({
      accessTokenProvider: new StaticGoogleAccessTokenProvider('secret-token'),
      maxRetries: 5,
      timeoutMilliseconds: 1_000,
      fetchImplementation: () => {
        requests += 1;
        return Promise.resolve(jsonResponse({}, 503));
      },
      sleep: () => Promise.resolve(),
      baseUrl: 'https://example.invalid/docs/v1',
    });

    await expect(client.readOpening('doc-id')).rejects.toBeInstanceOf(
      GoogleApiError,
    );
    expect(requests).toBe(2);
  });

  it('reads how the first tab opens for the title report', async () => {
    const paragraph = (
      namedStyleType: string,
      content: string,
      headingId?: string,
    ) => ({
      paragraph: {
        paragraphStyle: { namedStyleType, ...(headingId ? { headingId } : {}) },
        elements: [{ textRun: { content } }],
      },
    });
    const result = await createClient(
      jsonResponse({
        tabs: [
          {
            tabProperties: { tabId: 'first' },
            documentTab: {
              body: {
                content: [
                  {},
                  paragraph('NORMAL_TEXT', '\n'),
                  paragraph('TITLE', 'Pricing handbook\n', 'h.title'),
                  paragraph('SUBTITLE', 'For the sales team\n', 'h.sub'),
                  {
                    table: {
                      columns: 1,
                      tableRows: [
                        {
                          tableCells: [
                            {
                              content: [
                                paragraph(
                                  'HEADING_3',
                                  'Сontent fields\n',
                                  'h.cell',
                                ),
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  },
                  paragraph('HEADING_1', 'Rates\n', 'h.rates'),
                  paragraph('HEADING_1', 'Dіscounts\n', 'h.discounts'),
                  paragraph('TITLE', 'Appendix\n', 'h.appendix'),
                ],
              },
            },
          },
          {
            tabProperties: { tabId: 'second' },
            documentTab: {
              body: {
                content: [
                  paragraph('TITLE', 'Second tab\n'),
                  paragraph('HEADING_2', 'Nеxt steps\n', 'h.next'),
                  paragraph('HEADING_4', 'Contacts\n', 'h.contacts'),
                  paragraph('HEADING_2', 'contacts \n', 'h.contacts-again'),
                ],
              },
            },
          },
        ],
      }),
      [],
    ).inspectDocument('doc-id');

    expect(result.titleFacts).toEqual({
      version: 4,
      firstBlocks: ['title', 'subtitle', 'table'],
      candidate: {
        style: 'title',
        text: 'Pricing handbook',
        headingId: 'h.title',
        blockIndex: 0,
      },
      titleCount: 2,
      heading1Count: 2,
      titles: [
        { text: 'Pricing handbook', headingId: 'h.title', blockIndex: 0 },
        { text: 'Appendix', headingId: 'h.appendix', blockIndex: 5 },
      ],
      // Found in every tab and inside table cells, each with its tab.
      mixedScriptHeadings: [
        {
          text: 'Сontent fields',
          detail: 'U+0421 Cyrillic at character 1',
          headingId: 'h.cell',
          tabId: 'first',
        },
        {
          // CYRILLIC SMALL LETTER BYELORUSSIAN-UKRAINIAN I.
          text: 'Dіscounts',
          detail: 'U+0456 Cyrillic at character 2',
          headingId: 'h.discounts',
          tabId: 'first',
        },
        {
          text: 'Nеxt steps',
          detail: 'U+0435 Cyrillic at character 2',
          headingId: 'h.next',
          tabId: 'second',
        },
      ],
      /*
       * Each tab is read as a page of its own, in the order it shows its
       * headings. A Title line and a Heading 1 sit at the page's second
       * level, beside a Heading 2; the second tab goes from 2 to 4.
       */
      skippedHeadings: [
        {
          // In a one-cell frame, which the page shows in line, right after
          // the opening Title: a skip only if the page drops that line.
          text: 'Сontent fields',
          detail: 'Heading 3 under the title',
          whenTitleRemoved: true,
          headingId: 'h.cell',
          tabId: 'first',
        },
        {
          text: 'Contacts',
          detail: 'Heading 4 after Heading 2',
          headingId: 'h.contacts',
          tabId: 'second',
        },
      ],
      repeatedHeadings: [
        { text: 'contacts', headingId: 'h.contacts-again', tabId: 'second' },
      ],
    });
  });

  it('fails closed for nested tabs and invalid structural responses', async () => {
    await expect(
      createClient(
        jsonResponse({
          tabs: [
            {
              tabProperties: { tabId: 'parent' },
              childTabs: [{ tabProperties: { tabId: 'child' } }],
            },
          ],
        }),
      ).inspectDocument('nested'),
    ).rejects.toMatchObject({
      message: expect.stringContaining('Nested Google Docs tabs'),
      category: 'invalid_response',
      fileId: 'nested',
    });

    await expect(
      createClient(jsonResponse({ tabs: [] })).inspectDocument('empty'),
    ).rejects.toMatchObject({
      category: 'invalid_response',
      requestId: 'safe-request-id',
    });
  });

  it('categorizes permission failures without exposing the response body', async () => {
    await expect(
      createClient(
        jsonResponse({ private: 'not logged' }, 403),
      ).inspectDocument('forbidden'),
    ).rejects.toMatchObject({
      category: 'permission',
      status: 403,
      reasons: [],
      fileId: 'forbidden',
      requestId: 'safe-request-id',
    });
  });

  it.each([
    [403, 'SERVICE_DISABLED', 'permission'],
    [429, 'RATE_LIMIT_EXCEEDED', 'rate_limit'],
  ] as const)(
    'keeps only the ErrorInfo reason of a %i and names the inspected file',
    async (status, reason, category) => {
      let error: unknown;
      try {
        await createClient(
          jsonResponse(errorInfoBody(status, reason), status),
        ).inspectDocument('doc-id');
        expect.unreachable('Expected request to fail');
      } catch (caught: unknown) {
        error = caught;
      }

      expect(error).toBeInstanceOf(GoogleApiError);
      expect(error).toMatchObject({
        category,
        status,
        reasons: [reason],
        fileId: 'doc-id',
      });
      const line = describeGoogleApiError(error as GoogleApiError);
      expect(line).toBe(
        `status=${status} reason=${reason} fileId=doc-id requestId=safe-request-id`,
      );
      for (const text of [line, (error as Error).message]) {
        expect(text).not.toContain('private');
        expect(text).not.toContain('Private');
      }
    },
  );

  it('retries a 403 rate limit before inspecting', async () => {
    const delays: number[] = [];
    const responses = [
      jsonResponse(
        {
          error: {
            code: 403,
            errors: [
              { domain: 'usageLimits', reason: 'userRateLimitExceeded' },
            ],
          },
        },
        403,
      ),
      jsonResponse({ tabs: [{ tabProperties: { tabId: 'only' } }] }),
    ];
    const client = new GoogleDocsClient({
      accessTokenProvider: new StaticGoogleAccessTokenProvider('secret-token'),
      maxRetries: 1,
      timeoutMilliseconds: 1_000,
      fetchImplementation: async () =>
        responses.shift() ?? Promise.reject(new Error('Unexpected request')),
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
      baseUrl: 'https://example.invalid/docs/v1',
    });

    await expect(client.inspectDocument('doc-id')).resolves.toMatchObject({
      tabCount: 1,
    });
    expect(delays).toEqual([250]);
  });
});
