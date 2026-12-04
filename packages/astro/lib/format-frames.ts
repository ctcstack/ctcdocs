/**
 * What the frame of a PDF, a spreadsheet or a recording says (ADR-027,
 * ADR-046, ADR-047), said once for the build, which draws it on a Git
 * project's page, and the site Worker, which writes it into a store
 * project's shell (ADR-053). Web-standard only.
 */
import type { DocumentFormat } from '@ctcstack/ctcdocs-core/document-format';

function formatBytes(value: number): string {
  if (value < 1024 * 1024) {
    return `${Math.max(1, Math.round(value / 1024))} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

/** A PDF's length and size, as its frame names them: `12 pages · 1.2 MB`. */
export function pdfFactsLabel(bytes: number, pages: number | null): string {
  return [
    pages === null ? undefined : `${pages} ${pages === 1 ? 'page' : 'pages'}`,
    formatBytes(bytes),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A video's shape, as its player's `aspect-ratio` takes it: its own, a
 * phone's upright recording included, or the usual one Drive does not say.
 */
export function mediaShape(
  width: number | null,
  height: number | null,
): string {
  return width !== null && height !== null ? `${width} / ${height}` : '16 / 9';
}

/** Where Google Drive's own player plays a recording, framed. */
export function drivePlayerUrl(googleFileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(googleFileId)}/preview`;
}

/**
 * The link to a document's source. A Google Sheet opens in Google Sheets and
 * a Google Vids video in Google Vids; a PDF, an uploaded spreadsheet or a
 * recording is a file Drive stores.
 */
export function sourceLabel(
  format: DocumentFormat | undefined,
  facts: {
    readonly googleSheet?: boolean | undefined;
    readonly vids?: boolean | undefined;
  },
): string {
  return format === 'google-doc'
    ? 'Open in Google Docs'
    : facts.googleSheet
      ? 'Open in Google Sheets'
      : facts.vids
        ? 'Open in Google Vids'
        : 'Open in Google Drive';
}

/** What a PDF's frame says where the browser cannot show it in the page. */
export const PDF_NO_VIEWER =
  'This browser does not show a PDF inside the page. Open it with the link below.';

/** What a PDF's frame says of one too large to serve, after its facts. */
export const PDF_TOO_LARGE = 'is larger than the site can serve.';

/** Where a PDF too large to serve opens instead. */
export const PDF_IN_DRIVE = 'Open it in Google Drive';

/** What a recording's card says under a player. */
export const MEDIA_NOTE =
  'If the player does not play it, this link always does.';

/** The link a recording's card leads to. */
export function mediaAction(kind: 'video' | 'audio', vids: boolean): string {
  return `${kind === 'audio' ? 'Listen' : 'Watch'} in ${vids ? 'Google Vids' : 'Google Drive'}`;
}

/**
 * The frames' own sentences, as they read on a page, which any page may
 * repeat: they say nothing of a document, and the leak check (ADR-039)
 * would otherwise take one frame's wording on another page for the text
 * of a document its readers may not open.
 */
export const FRAME_WORDING: readonly string[] = [
  PDF_NO_VIEWER,
  `${PDF_TOO_LARGE} ${PDF_IN_DRIVE}.`,
  `${mediaAction('video', false)} ${MEDIA_NOTE}`,
  `${mediaAction('audio', false)} ${MEDIA_NOTE}`,
];
