/**
 * One document's conversion, from what Drive exports to the body, files and
 * facts of its page (ADR-053). The sync and the publisher share it, so a
 * document converts alike whichever pipeline publishes it: each gives it the
 * Drive clients it reads with and what it kept of the document's previous
 * page, and writes the result its own way.
 *
 * Nothing here reads the file system or the bucket.
 */
import { extractSafeZipEntries, UnsafeZipError } from '../archive/safe-zip.js';
import { IMAGE_VERSION } from '../assets/crop-png.js';
import { UnsafeAssetError } from '../assets/validate-asset.js';
import type { GoogleDocumentStructure } from '../google/docs-client.js';
import {
  type DriveItem,
  GOOGLE_DRIVE_PDF_MIME_TYPE,
  GOOGLE_SHEETS_MIME_TYPE,
  GOOGLE_VIDS_MIME_TYPE,
  mediaKind,
  spreadsheetFormat,
} from '../google/drive-types.js';
import { GoogleApiError } from '../google/google-api-error.js';
import type { HeldDocument } from '../generation/unpublished.js';
import {
  type InternalLinkTargets,
  rewriteInternalGoogleLinks,
} from '../links/rewrite-internal-links.js';
import {
  collectMarkdownLinkUrls,
  detectMarkdownFallbackReasons,
} from '../markdown/analyze-markdown.js';
import {
  describeMarkdown,
  MarkdownNormalizationError,
  normalizeMarkdown,
} from '../markdown/normalize-markdown.js';
import type { SyncedDocumentRecord } from '../manifest.js';
import { mediaPage } from '../media/media-page.js';
import {
  looksLikePdf,
  MAX_READ_BYTES,
  MAX_SITE_FILE_BYTES,
  PDF_TEXT_VERSION,
  pdfTextToMarkdown,
  readPdfText,
} from '../pdf/read-pdf.js';
import { readDelimited } from '../sheet/read-delimited.js';
import { readXlsx } from '../sheet/read-xlsx.js';
import { SHEET_VERSION, workbookToMarkdown } from '../sheet/sheet-markdown.js';
import type { WorkbookData } from '../sheet/workbook.js';
import { slugifySegment } from '../slug.js';
import type {
  GeneratedMediaFacts,
  GeneratedPdfFacts,
  GeneratedSheetFacts,
} from '../store/page-facts.js';
import type { SourceStructuralElement } from '../titles/source-title.js';
import { PLATFORM_ROUTES, PROJECT_LAYOUT } from '@ctcstack/ctcdocs-core';
import {
  convertHtmlArchive,
  HtmlArchiveConversionError,
  type HtmlArchiveConversionOptions,
} from './html-archive-converter.js';

/** The largest spreadsheet file the sync reads (ADR-046). */
const MAX_SHEET_BYTES = 50 * 1024 * 1024;

export interface DocumentExporter {
  exportMarkdown(fileId: string): Promise<Uint8Array>;
  exportHtmlZip?(fileId: string): Promise<Uint8Array>;
  /** A Google Sheet as an Excel workbook (ADR-046). */
  exportXlsx?(fileId: string): Promise<Uint8Array>;
}

export interface DocumentInspector {
  inspectDocument(fileId: string): Promise<GoogleDocumentStructure>;
  /** How a document opens, for the header of one the site does not show. */
  readOpening?(fileId: string): Promise<readonly SourceStructuralElement[]>;
}

/** What a conversion reads Drive with. */
export interface DocumentSources {
  readonly exporter: DocumentExporter;
  readonly inspector: DocumentInspector;
  /** Downloads a file, up to the most the sync reads. */
  readonly downloader: { downloadFile(fileId: string): Promise<Uint8Array> };
}

/** An image or file of a page, by where the sync writes it. */
interface ConvertedAsset {
  bytes: Uint8Array;
  repositoryPath: string;
}

/** A document's page before its frontmatter and record are written. */
export interface ConvertedDocument {
  body: string;
  description?: string;
  removedTitleHeading: boolean;
  assets: ConvertedAsset[];
  exportMode: SyncedDocumentRecord['exportMode'];
  warnings: string[];
  titleFacts: NonNullable<GoogleDocumentStructure['titleFacts']> | null;
  pdf?: GeneratedPdfFacts;
  sheet?: GeneratedSheetFacts;
  /** A spreadsheet as it was read, when it was read rather than reused. */
  workbook?: WorkbookData;
  media?: GeneratedMediaFacts;
  sourceChecksum?: string;
  pdfTextVersion?: number;
  sheetVersion?: number;
  undescribedImages?: number;
  croppedImages?: number;
  imageVersion?: number;
}

/**
 * The document's previous page, when it is published as it was recorded: a
 * PDF or a spreadsheet Drive reports unchanged reuses it instead of being
 * read again.
 */
export interface PreviousPage {
  readonly exportMode: SyncedDocumentRecord['exportMode'];
  readonly title: string;
  readonly description?: string | undefined;
  readonly warnings: readonly string[];
  readonly sourceChecksum?: string | undefined;
  readonly pdfTextVersion?: number | undefined;
  readonly sheetVersion?: number | undefined;
  /**
   * Its body, facts and files, read only when a reuse could apply;
   * `undefined` when they cannot be read back.
   */
  readonly page: () => Promise<
    | {
        readonly body: string;
        readonly pdf?: GeneratedPdfFacts | undefined;
        readonly sheet?: GeneratedSheetFacts | undefined;
        readonly files: readonly Uint8Array[];
      }
    | undefined
  >;
}

export interface ConvertDocumentInput {
  readonly item: DriveItem;
  /** The title its name gives, without an order number (ADR-013). */
  readonly title: string;
  readonly linkTargets: InternalLinkTargets;
  /** The permanent links of every published item, as site paths. */
  readonly publishedPermanentLinks: ReadonlySet<string>;
  readonly previous?: PreviousPage | undefined;
  /** What the body names an image by; see `convertHtmlArchive`. */
  readonly assetReference?: HtmlArchiveConversionOptions['assetReference'];
  /**
   * The lines of the header the project's documents open with (ADR-061),
   * which a description leaves out. A store publish describes a document
   * when it renders it instead, so new rules need no export.
   */
  readonly headerFields?: readonly { readonly name: string }[] | undefined;
}

/** The Drive or Docs address a page links its source with. */
export function sourceUrl(fileId: string, mimeType: string): string {
  const id = encodeURIComponent(fileId);
  if (mimeType === GOOGLE_SHEETS_MIME_TYPE) {
    return `https://docs.google.com/spreadsheets/d/${id}/edit`;
  }
  if (mimeType === GOOGLE_VIDS_MIME_TYPE) {
    return `https://docs.google.com/videos/d/${id}/edit`;
  }
  return mimeType === GOOGLE_DRIVE_PDF_MIME_TYPE ||
    spreadsheetFormat(mimeType) !== undefined ||
    mediaKind(mimeType) !== undefined
    ? `https://drive.google.com/file/d/${id}/view`
    : `https://docs.google.com/document/d/${id}/edit`;
}

/**
 * The published PDF's file name: its title in Latin letters and digits, so a
 * download is named after the document, or `document.pdf` when the title has
 * none to offer.
 */
function pdfFileName(title: string): string {
  const slug = slugifySegment(title).slice(0, 80).replace(/-+$/u, '');
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)
    ? `${slug}.pdf`
    : 'document.pdf';
}

/** Where the sync writes a document's images and files. */
export function generatedAssetsDirectory(fileId: string): string {
  return `${PROJECT_LAYOUT.generatedAssetsDirectory}/${fileId}`;
}

/**
 * Why one document cannot be published, when the cause is the document itself
 * and would stop it again on the next attempt: it is too large for Google to
 * export, its owner turned off downloading, or it holds content conversion
 * refuses. Such a document is held back and the rest of the corpus is
 * published (ADR-026). Anything else — authentication, permission, rate
 * limits, the network, a server error — says nothing about the document and
 * still stops the run.
 */
export function documentFailure(
  error: unknown,
  fileId: string,
): HeldDocument | undefined {
  if (error instanceof GoogleApiError) {
    if (error.fileId !== fileId) {
      return undefined;
    }
    if (error.category === 'export_size_limit') {
      return { reason: 'export-too-large' };
    }
    if (error.category === 'download_restricted') {
      return { reason: 'download-restricted' };
    }
    return undefined;
  }
  if (error instanceof MarkdownNormalizationError) {
    return {
      reason: 'content-rejected',
      detail: `Markdown normalization: ${[...new Set(error.issues.map((issue) => issue.code))].sort().join(', ')}`,
    };
  }
  // Their messages name a kind of problem, never document content.
  if (
    error instanceof UnsafeZipError ||
    error instanceof UnsafeAssetError ||
    error instanceof HtmlArchiveConversionError
  ) {
    return { reason: 'content-rejected', detail: error.message };
  }
  return undefined;
}

/** A Google Doc's body and images, from its Markdown or HTML export. */
async function convertGoogleDocument(
  input: ConvertDocumentInput,
  sources: DocumentSources,
): Promise<ConvertedDocument> {
  const { item, title, linkTargets } = input;
  const { exporter, inspector } = sources;
  const [markdownExport, structure] = await Promise.all([
    exporter.exportMarkdown(item.id),
    inspector.inspectDocument(item.id),
  ]);
  const fallbackReasons = new Set<string>(
    detectMarkdownFallbackReasons(markdownExport),
  );
  if (structure.hasEmbeddedDrawings) {
    fallbackReasons.add('embedded_drawing');
  }
  if (
    structure.hasImages ||
    structure.inlineObjectCount > 0 ||
    structure.positionedObjectCount > 0
  ) {
    fallbackReasons.add('media_object');
  }

  let normalized: {
    body: string;
    description?: string;
    removedTitleHeading: boolean;
  };
  let assets: ConvertedAsset[] = [];
  let exportMode: SyncedDocumentRecord['exportMode'] = 'markdown';
  let warnings: string[];
  let undescribedImages: number | undefined;
  let croppedImages: number | undefined;
  if (fallbackReasons.size > 0) {
    if (!exporter.exportHtmlZip) {
      throw new Error(
        'HTML ZIP export is required for this document but is unavailable.',
      );
    }
    const conversion = convertHtmlArchive(
      extractSafeZipEntries(await exporter.exportHtmlZip(item.id)),
      {
        documentId: item.id,
        documentTitle: title,
        ...(input.assetReference
          ? { assetReference: input.assetReference }
          : {}),
      },
    );
    normalized = {
      body: conversion.body,
      ...(conversion.description
        ? { description: conversion.description }
        : {}),
      removedTitleHeading: conversion.removedTitleHeading,
    };
    assets = conversion.assets.map((asset) => ({
      bytes: asset.bytes,
      repositoryPath: asset.repositoryPath,
    }));
    exportMode = 'hybrid';
    ({ undescribedImages, croppedImages } = conversion);
    warnings = [
      ...[...fallbackReasons].sort().map((reason) => `fallback:${reason}`),
      ...conversion.warnings,
    ];
  } else {
    const converted = normalizeMarkdown(markdownExport, title);
    normalized = converted;
    warnings = converted.warnings;
  }
  const rewritten = rewriteInternalGoogleLinks(normalized.body, linkTargets);
  const description = input.headerFields
    ? describeMarkdown(normalized.body, input.headerFields)
    : normalized.description;
  return {
    body: rewritten.body,
    ...(description ? { description } : {}),
    removedTitleHeading: normalized.removedTitleHeading,
    assets,
    exportMode,
    warnings: [...new Set([...warnings, ...rewritten.warnings])].sort(),
    titleFacts: structure.titleFacts ?? null,
    ...(undescribedImages === undefined ? {} : { undescribedImages }),
    ...(croppedImages === undefined ? {} : { croppedImages }),
    ...(exportMode === 'hybrid' ? { imageVersion: IMAGE_VERSION } : {}),
  };
}

/**
 * A PDF's page (ADR-027): the file itself when the site can serve it, and
 * its text, for search and for agents. A file Drive reports unchanged is not
 * downloaded again: its published text and file are reused, under its
 * current name.
 */
async function convertPdf(
  input: ConvertDocumentInput,
  sources: DocumentSources,
): Promise<ConvertedDocument> {
  const { item, title, previous } = input;
  const sourceChecksum = item.sha256Checksum
    ? `sha256:${item.sha256Checksum}`
    : undefined;
  const fileName = pdfFileName(title);
  const assetPath = `${generatedAssetsDirectory(item.id)}/${fileName}`;
  const common = {
    removedTitleHeading: false,
    exportMode: 'pdf' as const,
    titleFacts: null,
    ...(sourceChecksum ? { sourceChecksum } : {}),
    pdfTextVersion: PDF_TEXT_VERSION,
  };

  if (
    previous?.exportMode === 'pdf' &&
    sourceChecksum !== undefined &&
    previous.sourceChecksum === sourceChecksum &&
    previous.pdfTextVersion === PDF_TEXT_VERSION
  ) {
    const page = await previous.page();
    const facts = page?.pdf;
    const [published, ...others] = page?.files ?? [];
    if (
      page &&
      facts &&
      others.length === 0 &&
      (facts.file === undefined) === (published === undefined)
    ) {
      return {
        ...common,
        body: page.body,
        ...(previous.description ? { description: previous.description } : {}),
        assets: published
          ? [{ repositoryPath: assetPath, bytes: published }]
          : [],
        warnings: [...previous.warnings],
        pdf: {
          ...(published ? { file: fileName } : {}),
          bytes: facts.bytes,
          pages: facts.pages,
        },
      };
    }
  }

  const size = item.size === undefined ? undefined : Number(item.size);
  if (size !== undefined && size > MAX_READ_BYTES) {
    return {
      ...common,
      body: '',
      assets: [],
      warnings: ['pdf:too_large_to_read'],
      pdf: { bytes: size, pages: null },
    };
  }
  const bytes = await sources.downloader.downloadFile(item.id);
  if (!looksLikePdf(bytes)) {
    throw new UnsafeAssetError('The file is not a PDF.');
  }
  const text = await readPdfText(bytes);
  const markdown = pdfTextToMarkdown(text.pages, title);
  const onSite = bytes.byteLength <= MAX_SITE_FILE_BYTES;
  return {
    ...common,
    body: markdown.body,
    ...(markdown.description ? { description: markdown.description } : {}),
    assets: onSite ? [{ repositoryPath: assetPath, bytes }] : [],
    warnings: [
      ...(text.unreadable
        ? [`pdf:${text.unreadable}`]
        : markdown.hasText
          ? []
          : ['pdf:no_text']),
      ...(markdown.truncated ? ['pdf:text_truncated'] : []),
      ...(onSite ? [] : ['pdf:not_on_site']),
    ].sort(),
    pdf: {
      ...(onSite ? { file: fileName } : {}),
      bytes: bytes.byteLength,
      pages: text.pageCount,
    },
  };
}

/**
 * A spreadsheet's page (ADR-046): its visible sheets as tables, and how its
 * formulas calculate. A Google Sheet is exported as a workbook; an uploaded
 * file Drive reports unchanged is not downloaded again, and its page is
 * reused with its links brought up to date.
 */
async function convertSheet(
  input: ConvertDocumentInput,
  sources: DocumentSources,
): Promise<ConvertedDocument> {
  const { item, title, previous, linkTargets, publishedPermanentLinks } = input;
  const format = spreadsheetFormat(item.mimeType);
  const sourceChecksum =
    format !== 'google-sheets' && item.sha256Checksum
      ? `sha256:${item.sha256Checksum}`
      : undefined;
  const common = {
    removedTitleHeading: false,
    assets: [],
    exportMode: 'sheet' as const,
    titleFacts: null,
    ...(sourceChecksum ? { sourceChecksum } : {}),
    sheetVersion: SHEET_VERSION,
  };
  const linked = (body: string, warnings: readonly string[]) => {
    const rewritten = rewriteInternalGoogleLinks(body, linkTargets, {
      compactTables: true,
    });
    return {
      body: rewritten.body,
      warnings: [...new Set([...warnings, ...rewritten.warnings])].sort(),
    };
  };

  /*
   * The page is reused only as it would be written again: under the same
   * title, which decides a caption it leaves out and its description, and
   * with every link to another page still leading to one. A link to a
   * document that has left the site cannot be turned back into its Google
   * address from the page, so the file is read again.
   */
  const linksStillLead = (body: string) =>
    collectMarkdownLinkUrls(body).every((url) => {
      if (!url.startsWith(`/${PLATFORM_ROUTES.permanentLinks}/`)) {
        return true;
      }
      const path = url.replace(/[?#].*$/u, '');
      return publishedPermanentLinks.has(
        path.endsWith('/') ? path : `${path}/`,
      );
    });
  if (
    previous?.exportMode === 'sheet' &&
    sourceChecksum !== undefined &&
    previous.sourceChecksum === sourceChecksum &&
    previous.sheetVersion === SHEET_VERSION &&
    previous.title === title
  ) {
    const page = await previous.page();
    if (page?.sheet && linksStillLead(page.body)) {
      return {
        ...common,
        ...linked(
          page.body,
          previous.warnings.filter((warning) => warning.startsWith('sheet:')),
        ),
        ...(previous.description ? { description: previous.description } : {}),
        sheet: page.sheet,
      };
    }
  }

  let bytes: Uint8Array;
  if (format === 'google-sheets') {
    if (!sources.exporter.exportXlsx) {
      throw new Error('Spreadsheet export is unavailable.');
    }
    bytes = await sources.exporter.exportXlsx(item.id);
  } else {
    const size = item.size === undefined ? undefined : Number(item.size);
    if (size !== undefined && size > MAX_SHEET_BYTES) {
      throw new UnsafeAssetError(
        'The spreadsheet is larger than the 50 MB the site reads.',
      );
    }
    bytes = await sources.downloader.downloadFile(item.id);
    if (bytes.byteLength > MAX_SHEET_BYTES) {
      throw new UnsafeAssetError(
        'The spreadsheet is larger than the 50 MB the site reads.',
      );
    }
  }
  let markdown;
  let workbook: WorkbookData;
  try {
    workbook =
      format === 'csv' || format === 'tsv'
        ? readDelimited(bytes, title, format === 'tsv')
        : readXlsx(bytes);
    markdown = workbookToMarkdown(workbook, title);
  } catch (error: unknown) {
    if (error instanceof UnsafeAssetError) {
      throw error;
    }
    /*
     * Reading a spreadsheet is reading a file someone uploaded, in a shape
     * no test foresaw. Whatever stops it holds back that one spreadsheet
     * (ADR-026), named by the kind of error and never by its content, and
     * the rest of the site is published.
     */
    throw new UnsafeAssetError(
      `The spreadsheet could not be converted (${error instanceof Error ? error.name : 'unknown error'}).`,
      { cause: error },
    );
  }
  return {
    ...common,
    ...linked(markdown.body, markdown.warnings),
    ...(markdown.description ? { description: markdown.description } : {}),
    sheet: {
      sheets: markdown.sheets,
      formulas: markdown.formulas,
      googleSheet: format === 'google-sheets',
    },
    workbook,
  };
}

/**
 * A recording's page (ADR-047), from the metadata the inventory already
 * holds: the file is never downloaded. Its description's links are
 * rewritten as a document's are.
 */
function convertMedia(input: ConvertDocumentInput): ConvertedDocument {
  const page = mediaPage(input.item);
  const rewritten = rewriteInternalGoogleLinks(page.body, input.linkTargets);
  return {
    body: rewritten.body,
    ...(page.description ? { description: page.description } : {}),
    removedTitleHeading: false,
    assets: [],
    exportMode: page.facts.kind,
    warnings: rewritten.warnings,
    titleFacts: null,
    media: page.facts,
    sourceChecksum: page.checksum,
  };
}

/** Converts one document, of whichever kind Drive holds. */
export async function convertDocument(
  input: ConvertDocumentInput,
  sources: DocumentSources,
): Promise<ConvertedDocument> {
  const { mimeType } = input.item;
  return mimeType === GOOGLE_DRIVE_PDF_MIME_TYPE
    ? convertPdf(input, sources)
    : spreadsheetFormat(mimeType) !== undefined
      ? convertSheet(input, sources)
      : mediaKind(mimeType) !== undefined
        ? convertMedia(input)
        : convertGoogleDocument(input, sources);
}
