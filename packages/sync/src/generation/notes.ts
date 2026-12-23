/**
 * What a reader or an editor should know about a published page, though it is
 * on the site (ADR-028).
 *
 * Conversion changes some documents on the way: a link with an address the
 * site will not publish is dropped, a merged cell that cannot be read is split.
 * Drive's structure can surprise too: two files in one folder with the same
 * name become two pages called the same, and two items with one order number
 * leave their order to chance. The pipeline knew all of this and recorded it as
 * codes in the manifest or counted it in a log. Here each becomes a note with
 * the document it concerns and what to do, in a catalog like the reasons a file
 * is not on the site (ADR-025).
 *
 * Routine differences are not notes: a document that goes through the HTML
 * export for its images, or loses the inline styles the site replaces with
 * its own, reads the same on the site.
 */
import { documentName } from '../google/drive-types.js';
import type {
  InventoryIssue,
  InventorySelection,
  SelectedInventoryItem,
} from '../inventory/inventory-graph.js';
import {
  documentFormat,
  isGoogleDocRecord,
  isMediaRecord,
  type SyncedDocumentRecord,
} from '../manifest.js';
import { plural } from '../plural.js';
import { slugifySegment } from '../slug.js';
import { parseOrderedLabel } from '../ordered-label.js';
import type { FactNote } from '../company-facts/facts-notes.js';
import type { RuleNote } from './content-rules.js';
import type { NearDuplicate } from './near-duplicates.js';
import {
  describeFileType,
  driveUrl,
  folderLabels,
  folderTrail,
} from './unpublished.js';

export type NoteCode =
  | 'status-off-site'
  | 'status-review'
  | 'header-incomplete'
  | 'title-rule'
  | 'bank-account'
  | 'duplicate-name'
  | 'duplicate-order'
  | 'several-landing-documents'
  | 'unread-order-number'
  | 'ignored-folder-missing'
  | 'image-removed'
  | 'image-crop-not-applied'
  | 'link-removed'
  | 'heading-link-shortened'
  | 'link-outside-site'
  | 'table-merge-removed'
  | 'formatting-removed'
  | 'code-block-unclosed'
  | 'pdf-text-truncated'
  | 'document-over-agent-limit'
  | 'document-long'
  | 'pdf-long'
  | 'sheet-long'
  | 'image-undescribed'
  | 'image-large'
  | 'summary-missing'
  | 'media-undescribed'
  | 'document-near-duplicate'
  | 'document-stale'
  | 'facts-not-applied'
  | 'fact-row-failed'
  | 'fact-unknown'
  | 'fact-no-value'
  | 'fact-not-shown'
  | 'fact-link-text-differs';

export interface NoteKind {
  code: NoteCode;
  title: string;
  /** What to do, short enough for a table cell. */
  action: string;
  instruction: string;
}

/** In the order the page shows them: what readers notice first. */
export const NOTE_KINDS: readonly NoteKind[] = [
  {
    code: 'bank-account',
    title: 'A document holds a bank account number',
    action: 'Remove it from the document',
    instruction:
      'Everyone who may open the page reads the number, and so do the AI agents that answer from it. Remove it from the document, and say where it is kept instead. The number itself is not shown here: in Google Docs, search the document for “IBAN”, or for the country’s two letters it starts with.',
  },
  {
    code: 'status-off-site',
    title: 'A document with this status should not be on the site',
    action: 'Finish it, or move it out',
    instruction:
      'The header gives the document a status this project keeps off the site, yet readers and AI agents find it and take it for the answer. If the document is ready, change its status in the header; if not, move it out of the published folders until it is.',
  },
  {
    code: 'document-near-duplicate',
    title: 'Documents hold the same text',
    action: 'Keep one, link to it',
    instruction:
      'The documents named together share nearly all their text, or one holds the other whole. As one copy is edited the other goes out of date, and readers and AI agents find both and cannot tell which is right. Keep the text in one document, remove the other or replace its text with a link to the one you keep. If both must stay, make each say what only it covers.',
  },
  {
    code: 'duplicate-name',
    title: 'Documents share a name',
    action: 'Rename one, or remove it',
    instruction:
      'Readers and AI agents find pages called the same and cannot tell which is right. If all of them belong on the site, rename them so they can be told apart; if one is a copy, move it out of the published folders. Files of different formats, such as a document and its PDF or recording, may share a name, and so may the landing documents of different folders.',
  },
  {
    code: 'facts-not-applied',
    title: 'The company facts were not updated',
    action: 'Fix the facts sheet',
    instruction:
      'The sheet of company facts could not be read as a whole, so every document keeps the values the site had before, and a change made since does not show. Give each visible tab that holds facts a header row with a Key and a Value column, each named once, and keep the sheet within what the site reads.',
  },
  {
    code: 'fact-row-failed',
    title: 'A row of the facts sheet gives no new value',
    action: 'Fix the row',
    instruction:
      'Documents keep the value this key had before, or none if it is new, until the row is fixed. A key is lowercase letters, digits and underscores in two or more parts joined by dots, and appears once in the sheet; a value is at most 500 characters, of the row’s type, and comes from no error or formula that changes at every export.',
  },
  {
    code: 'fact-unknown',
    title: 'A document names a fact the sheet does not have',
    action: 'Fix the key, or add the fact',
    instruction:
      'Readers see what the document wrote instead of a value: the link text, or the key in braces. Correct the key in the document, or add a row for it to the facts sheet; a new row the sheet notes as failed gives no value until it is fixed. If the project’s facts sheet is not on the site, every reference is noted here.',
  },
  {
    code: 'fact-no-value',
    title: 'A document names a fact with no value',
    action: 'Fill in the value',
    instruction:
      'The facts sheet has the key but no value for it now, so readers see what the document wrote. Fill in the value in the sheet, or remove the reference if the fact no longer applies.',
  },
  {
    code: 'fact-not-shown',
    title: 'A document may not show a fact',
    action: 'Move the sheet or the document',
    instruction:
      'The document’s readers may not read the facts sheet, so its references keep what the document wrote. Facts are shown only where a link to the sheet could be: publish the sheet to readers who include the document’s, or move the document.',
  },
  {
    code: 'image-crop-not-applied',
    title: 'A cropped image is shown whole',
    action: 'Check what was cropped away',
    instruction:
      'The image is cropped in Google Docs in a way the site cannot repeat: it is not a PNG, it is also rotated, or its frame cannot be read. So the site shows it as it was inserted, the part cropped away included, to readers and to AI agents. Check that nothing in that part should stay out of the documentation. To show only what you kept, crop the image before inserting it, or insert it as a PNG.',
  },
  {
    code: 'image-removed',
    title: 'An image was left out',
    action: 'Insert the image again',
    instruction:
      'The export of the document named an image the sync could not find, so the page shows the text without it. Insert the image again in Google Docs.',
  },
  {
    code: 'link-removed',
    title: 'A link was removed',
    action: 'Fix the link',
    instruction:
      'A link pointed to an address the site does not publish, such as a local file or a script, so its text is on the page without the link. Point it to a web page, a Google Drive file or an email address.',
  },
  {
    code: 'heading-link-shortened',
    title: 'A link to a heading opens the top of the page',
    action: 'Nothing, or link the page',
    instruction:
      'A link pointed to a heading inside another document. The site links to that document, but not to the heading, so a reader lands at the top of the page.',
  },
  {
    code: 'status-review',
    title: 'A document is marked for review',
    action: 'Review it, then change its status',
    instruction:
      'The header says the document has to be checked before anyone relies on it. Read it through, correct what is wrong, and change the status and the date of the review in the header.',
  },
  {
    code: 'title-rule',
    title: 'A title does not follow the naming rule',
    action: 'Rename the file in Drive',
    instruction:
      'The site shows the file’s name as the page’s title, and this project starts every title with a label from its list, so that people and AI agents know from the title alone what a document is. Rename the file in Drive; what to change stands under each name.',
  },
  {
    code: 'header-incomplete',
    title: 'The document header is missing or incomplete',
    action: 'Fill in the header',
    instruction:
      'This project opens every Google Doc with a few lines that say what the document is, whether it holds, and who answers for it. Add the lines at the top of the document, each as a name, a colon and a value; what is missing stands under each document.',
  },
  {
    code: 'link-outside-site',
    title: 'A link leads to a Google file that is not on this site',
    action: 'Publish the file, or link a page',
    instruction:
      'A link points to a Google Doc or a Drive file outside the published folders. A colleague with access in Drive can open it, but the site cannot show it, and an AI agent reading the site cannot follow it. If the file belongs in the documentation, move it into the published folders; otherwise link to a page of this site where one covers it. Links to spreadsheets, slides and folders are not counted, because the site does not publish them, and neither are links whose address does not say what the file is.',
  },
  {
    code: 'table-merge-removed',
    title: 'A merged table cell was split',
    action: 'Check the table',
    instruction:
      'A merged cell in a table spanned a number of rows or columns the site cannot read, so it is shown unmerged. Check that the table still reads right, and merge the cells again in Google Docs if not.',
  },
  {
    code: 'formatting-removed',
    title: 'Formatting the site does not show was removed',
    action: 'Check the page',
    instruction:
      'The document held elements the site does not publish, such as an embedded frame, and they were left out. Check the page, and replace what is missing with a link.',
  },
  {
    code: 'code-block-unclosed',
    title: 'A code block is never closed',
    action: 'Close the code block',
    instruction:
      'A line of three backticks opens a code block and no second one closes it, so everything after it shows as code. Add a line of three backticks where the code ends.',
  },
  {
    code: 'pdf-text-truncated',
    title: 'Only part of the PDF is searchable',
    action: 'Split the PDF',
    instruction:
      'The PDF holds more text than the site indexes, a million characters, so search finds only its first part. The file itself is complete. Split it if all of it should be found.',
  },
  {
    code: 'document-over-agent-limit',
    title: 'AI agents read only the beginning of a document',
    action: 'Split it into shorter documents',
    instruction:
      'The document is longer than an AI agent is given when it reads one, so an agent reads only its beginning and does not know what the rest says. Split it into a folder of shorter documents, one subject each: each part then has its own page, title and search results, and is read whole. Keep the document itself for one of the parts, so that its permanent link, and every link to it from another document, still leads to it.',
  },
  {
    code: 'document-long',
    title: 'A document is long enough to split',
    action: 'Split it into shorter documents',
    instruction:
      'The document is longer than the length this site notes. People scroll past most of it to find their part, and an AI agent reads all of it to answer about one, which costs it and makes its answers worse. Split it into a folder of shorter documents, one subject each: each part then has its own page, title and search results. Keep the document itself for one of the parts, so that its permanent link, and every link to it from another document, still leads to it.',
  },
  {
    code: 'pdf-long',
    title: 'A PDF is long to read whole',
    action: 'Nothing, if it must stay a PDF',
    instruction:
      'The PDF holds more text than the length this site notes. The site publishes a PDF as it is, so this is a note rather than a task: an AI agent reads all of it to answer about one part, and past the length an agent is given at once it reads only the beginning. If the PDF was saved from a Google Doc, publishing the document instead, split into shorter ones, lets people and agents read the part they need.',
  },
  {
    code: 'sheet-long',
    title: 'A spreadsheet is long to read whole',
    action: 'Hide or split what readers do not need',
    instruction:
      'The spreadsheet holds more than the length this site notes, so an AI agent reads all of it to answer about one table, and past the length an agent is given at once it reads only the beginning. Hide the sheets readers do not need, since a hidden sheet is not published, or split the spreadsheet into one per subject.',
  },
  {
    code: 'image-undescribed',
    title: 'An image has no description',
    action: 'Add alt text',
    instruction:
      'The image has no alt text, so people using a screen reader, and AI agents reading the page as text, learn nothing of what it shows. In Google Docs, right-click the image, choose Alt text, and describe it in a sentence.',
  },
  {
    code: 'image-large',
    title: 'An image is larger than this site expects',
    action: 'Use a smaller image',
    instruction:
      'The image file is larger than the size this site notes, so it is slow to open, and an AI agent may be refused it: some AI services take images of a few megabytes at most. Insert a smaller one: a screenshot cropped to what matters before it is inserted, or a photo as JPEG.',
  },
  {
    code: 'summary-missing',
    title: 'The page has no summary',
    action: 'Add an opening sentence',
    instruction:
      "The site takes a page's summary from its first paragraph of plain text. This document has none, only headings, lists or tables, so search results, the section page and the index AI agents read show its title alone. Add a sentence under the title that says what the document is for.",
  },
  {
    code: 'media-undescribed',
    title: 'A recording has no description',
    action: 'Describe it in Drive',
    instruction:
      "The site does not watch or listen to a recording: its page shows the recording's name and the description written in Drive, and that is all search and AI agents know of it. In Drive, right-click the file, choose File information → Details and fill in its description: what it shows, for whom, and the steps or topics in order. Rename it too if its name is what the recorder chose. The page changes on the next sync.",
  },
  {
    code: 'document-stale',
    title: 'A document has not been edited for a long time',
    action: 'Review it, then edit or retire it',
    instruction:
      'Nobody has edited this document in Drive for longer than this site asks: readers and AI agents cannot tell whether it still holds. Read it through. If it is right, make any small edit that keeps it current, such as the date it was reviewed; if it is not, correct it, or move it out of the published folders.',
  },
  {
    code: 'fact-link-text-differs',
    title: 'A link to a fact shows another value in Drive',
    action: 'Nothing, or refresh the link text',
    instruction:
      'The site shows the value from the facts sheet, while the document in Google Docs still shows the text it was written with. Readers of the site are not affected; editors in Drive see the older text. Write the current value as the link text, or let the project’s script refresh the links.',
  },
  {
    code: 'duplicate-order',
    title: 'Two items share an order number',
    action: 'Renumber one',
    instruction:
      'Two items in a folder start with the same number, so their order on the site falls back to their names. Give each its own number in Drive.',
  },
  {
    code: 'several-landing-documents',
    title: 'A folder has more than one landing document',
    action: 'Rename all but one',
    instruction:
      'A folder may hold one document named like its landing page, such as Overview, which the site shows first. This one is another; rename it so the folder opens where it should.',
  },
  {
    code: 'unread-order-number',
    title: 'A number in the name is not read as an order',
    action: 'Write it as "01 - Name"',
    instruction:
      'The name starts with a number, but not in a form the site reads as an order, so the number shows in the title. Write it as "01 - Name" or "[1] Name", or remove it.',
  },
  {
    code: 'ignored-folder-missing',
    title: 'A folder the configuration ignores is not there',
    action: 'Update the configuration',
    instruction:
      'The site is configured to leave out a folder that is no longer in the published folders. Ask whoever maintains the site to remove it from GOOGLE_IGNORED_FOLDER_IDS.',
  },
];

/** What conversion recorded, by the note it is. Routine codes are absent. */
const WARNING_NOTES: Readonly<Record<string, NoteCode>> = {
  removed_unsafe_image: 'image-removed',
  image_crop_not_applied: 'image-crop-not-applied',
  removed_unsafe_link: 'link-removed',
  'link:removed_google_anchor': 'heading-link-shortened',
  'link:outside_site': 'link-outside-site',
  removed_invalid_table_span: 'table-merge-removed',
  removed_unsupported_html: 'formatting-removed',
  unterminated_code_fence: 'code-block-unclosed',
  'pdf:text_truncated': 'pdf-text-truncated',
};

const ISSUE_NOTES: Readonly<Record<string, NoteCode>> = {
  duplicate_navigation_order: 'duplicate-order',
  multiple_landing_documents: 'several-landing-documents',
  unrecognized_order_prefix: 'unread-order-number',
  ignored_not_found: 'ignored-folder-missing',
  ignored_outside_root: 'ignored-folder-missing',
};

/** The sizes of the images each page publishes, and the size to note. */
interface PublishedImageSizes {
  /** From the project configuration: `sync.largeImageMegabytes`. */
  largeImageMegabytes: number;
  /** Bytes of each image file a document publishes, by Google file ID. */
  imageBytes: ReadonlyMap<string, readonly number[]>;
}

/** The length of each page's text, and the two lines to note (ADR-043). */
interface PublishedDocumentLengths {
  /** From the project configuration: `sync.largeDocumentCharacters`. */
  largeDocumentCharacters: number;
  /** The characters an AI agent reads of a document: the cut `fetch` makes. */
  fetchCharacters: number;
  /** Characters of each page's Markdown body, by Google file ID. */
  characters: ReadonlyMap<string, number>;
}

/** What the run published, measured from its output. */
export interface PublishedSizes {
  images?: PublishedImageSizes;
  documents?: PublishedDocumentLengths;
  /** Documents sharing their text, by Google file ID (ADR-049). */
  nearDuplicates?: ReadonlyMap<string, readonly NearDuplicate[]>;
  /**
   * Documents whose every link to a Google file off the site leads to an
   * archive the report names, by Google file ID (ADR-054).
   */
  linksOnlyToArchives?: ReadonlySet<string>;
  /** Notes on company facts, by Google file ID (ADR-060). */
  companyFacts?: ReadonlyMap<string, readonly FactNote[]>;
  /** What breaks the project's own rules, by Google file ID (ADR-061). */
  contentRules?: ReadonlyMap<string, readonly RuleNote[]>;
}

/**
 * A published document as notes read it: what a Git record and a store
 * manifest's document both say, the store's under a Git record's names.
 */
type NoteRecord = Pick<
  SyncedDocumentRecord,
  | 'googleFileId'
  | 'googleName'
  | 'googleModifiedTime'
  | 'stableSlug'
  | 'exportMode'
  | 'warnings'
  | 'undescribedImages'
  | 'description'
>;

/** The published corpus as notes read it. */
export interface NotesManifest {
  readonly documents: Readonly<Record<string, NoteRecord>>;
  readonly folders: Readonly<
    Record<string, { readonly stableSlug?: string | undefined }>
  >;
}

/** When a document is old enough to ask for its review (ADR-049). */
export interface ReviewLines {
  /** The run's time. */
  now: Date;
  /** From the project configuration: `sync.staleAfterMonths`; 0 for none. */
  months: number;
  /** Months by Drive folder ID, from `sync.staleFolders`, for what is below. */
  folders: ReadonlyMap<string, number>;
}

/** Another document a note is about, beside the one it is filed under. */
export interface NotedDocument {
  id: string;
  name: string;
  folderPath: string[];
  sourceUrl: string;
  slug?: string;
  detail?: string;
}

export interface ReportNote {
  id: string;
  name: string;
  folderPath: string[];
  type: string;
  sourceUrl: string;
  /** The page on the site, when the item has one. */
  slug?: string;
  note: NoteCode;
  detail?: string;
  /** The rest of a group of duplicates, which is one thing to fix. */
  others?: NotedDocument[];
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function noteFor(
  selected: SelectedInventoryItem,
  note: NoteCode,
  slug: string | undefined,
  detail?: string,
): ReportNote {
  const { item } = selected;
  return {
    id: item.id,
    name: item.name,
    folderPath: folderLabels(selected),
    type: describeFileType(item.mimeType),
    sourceUrl: driveUrl(selected),
    ...(slug ? { slug } : {}),
    note,
    ...(detail ? { detail } : {}),
  };
}

const quoted = (name: string) => `“${name}”`;

/** One decimal, the way a file size reads: `4.3 MB`. */
const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

/** Thousands apart, the way a count reads: `52,341`. */
const grouped = (count: number) =>
  String(count).replace(/\B(?=(\d{3})+$)/gu, ',');

function largeImages(
  bytes: readonly number[],
  images: PublishedImageSizes,
): string | undefined {
  const over = bytes
    .filter((size) => size > images.largeImageMegabytes * 1_000_000)
    .sort((left, right) => right - left);
  const [largest] = over;
  if (largest === undefined) {
    return undefined;
  }
  const limit = `${images.largeImageMegabytes} MB`;
  return over.length === 1
    ? `1 image over ${limit}: ${megabytes(largest)}`
    : `${plural(over.length, 'image')} over ${limit}, the largest ${megabytes(largest)}`;
}

/**
 * A page longer than an AI agent reads, or than the line, gets one note: the
 * first that applies. A PDF's editor usually cannot split it, so its note
 * says how long it is and whether agents read it whole, and asks nothing; a
 * spreadsheet's says what its editor can do instead of splitting a document.
 */
function longDocument(
  record: NoteRecord,
  lengths: PublishedDocumentLengths,
): { code: NoteCode; detail: string } | undefined {
  const characters = lengths.characters.get(record.googleFileId) ?? 0;
  const format = documentFormat(record);
  const pdf = format === 'pdf';
  const sheet = format === 'sheet';
  if (characters > lengths.fetchCharacters) {
    return {
      code: pdf
        ? 'pdf-long'
        : sheet
          ? 'sheet-long'
          : 'document-over-agent-limit',
      detail: `${grouped(characters)} characters; AI agents read the first ${grouped(lengths.fetchCharacters)}`,
    };
  }
  if (characters > lengths.largeDocumentCharacters) {
    return {
      code: pdf ? 'pdf-long' : sheet ? 'sheet-long' : 'document-long',
      detail: `${grouped(characters)} characters, over ${grouped(lengths.largeDocumentCharacters)}`,
    };
  }
  return undefined;
}

/**
 * The notes for the corpus as it is published: `selection` is the inventory
 * the run published from, `manifest` what it published, and `sizes` the
 * sizes of the image files and the lengths of the pages it published.
 */
export function createNotes(
  selection: InventorySelection,
  manifest: NotesManifest,
  sizes: PublishedSizes = {},
  review?: ReviewLines,
  landingTitles: readonly string[] = [],
): ReportNote[] {
  const { images, documents, nearDuplicates, linksOnlyToArchives } = sizes;
  const itemsById = new Map<string, SelectedInventoryItem>(
    [...selection.folders, ...selection.documents].map((selected) => [
      selected.item.id,
      selected,
    ]),
  );
  const slugOf = (id: string) =>
    manifest.documents[id]?.stableSlug ?? manifest.folders[id]?.stableSlug;
  const notes: ReportNote[] = [];

  for (const record of Object.values(manifest.documents)) {
    const selected = itemsById.get(record.googleFileId);
    if (!selected) {
      continue;
    }
    const codes = new Set(
      record.warnings.flatMap((warning) => {
        const note = WARNING_NOTES[warning];
        return note ? [note] : [];
      }),
    );
    // Readers reach such an archive in Drive on purpose; nothing is to fix.
    if (linksOnlyToArchives?.has(record.googleFileId)) {
      codes.delete('link-outside-site');
    }
    for (const code of codes) {
      notes.push(noteFor(selected, code, record.stableSlug));
    }
    const undescribed = record.undescribedImages ?? 0;
    if (undescribed > 0) {
      notes.push(
        noteFor(
          selected,
          'image-undescribed',
          record.stableSlug,
          plural(undescribed, 'image'),
        ),
      );
    }
    const large = images
      ? largeImages(images.imageBytes.get(record.googleFileId) ?? [], images)
      : undefined;
    if (large) {
      notes.push(noteFor(selected, 'image-large', record.stableSlug, large));
    }
    const long = documents ? longDocument(record, documents) : undefined;
    if (long) {
      notes.push(noteFor(selected, long.code, record.stableSlug, long.detail));
    }
    /*
     * A PDF's summary is its extracted text and a spreadsheet's is written
     * from its sheets, neither of which an editor can write.
     */
    if (isGoogleDocRecord(record) && !record.description) {
      notes.push(noteFor(selected, 'summary-missing', record.stableSlug));
    }
    // A recording's summary is the description its editor writes in Drive.
    if (isMediaRecord(record) && !record.description) {
      notes.push(noteFor(selected, 'media-undescribed', record.stableSlug));
    }
    const stale = review
      ? staleDetail(record, selected, review, itemsById)
      : undefined;
    if (stale) {
      notes.push(noteFor(selected, 'document-stale', record.stableSlug, stale));
    }
    for (const { code, detail } of [
      ...(sizes.companyFacts?.get(record.googleFileId) ?? []),
      ...(sizes.contentRules?.get(record.googleFileId) ?? []),
    ]) {
      notes.push(noteFor(selected, code, record.stableSlug, detail));
    }
  }

  const inOrder = (left: string, right: string) => {
    const [a, b] = [itemsById.get(left), itemsById.get(right)];
    // A targeted run selects one file: those it did not select come last.
    return (
      Number(b !== undefined) - Number(a !== undefined) ||
      (a && b ? compareSelected(a, b) : 0) ||
      compareText(left, right)
    );
  };
  /** One note for a group, filed under its first document. */
  const groupNote = (
    code: NoteCode,
    [first = '', ...rest]: readonly string[],
    detailOf: (id: string) => string | undefined,
  ) => {
    const selected = itemsById.get(first);
    if (!selected || !manifest.documents[first] || rest.length === 0) {
      return;
    }
    notes.push({
      ...noteFor(selected, code, slugOf(first)),
      others: rest.map((id) =>
        notedDocument(id, itemsById.get(id), manifest, detailOf(id)),
      ),
    });
  };

  const nameOf = (id: string) =>
    itemsById.get(id)?.item.name ?? manifest.documents[id]?.googleName ?? id;
  const copies = duplicateGroups(nearDuplicates ?? new Map(), inOrder);
  for (const group of copies) {
    const relations = new Map(
      (nearDuplicates?.get(group[0] ?? '') ?? []).map((duplicate) => [
        duplicate.id,
        duplicate,
      ]),
    );
    const firstName = nameOf(group[0] ?? '');
    groupNote('document-near-duplicate', group, (id) =>
      relationText(relations.get(id), firstName),
    );
  }

  /*
   * Two names the site cannot tell apart are one title in search and in an
   * assistant's answer, wherever the files are and whatever their case or
   * punctuation says. A document kept beside its PDF or its recording is the
   * same material in another format, not a copy (ADR-054), and every folder
   * may open with a document of one name.
   */
  const landing = new Set(landingTitles.map(slugifySegment));
  const byName = new Map<string, string[]>();
  for (const { item, parentId } of selection.documents) {
    if (!manifest.documents[item.id]) {
      continue;
    }
    const name = slugifySegment(parseOrderedLabel(documentName(item)).label);
    const key = [
      landing.has(name) ? (parentId ?? '') : '',
      item.mimeType,
      name,
    ].join('/');
    byName.set(key, [...(byName.get(key) ?? []), item.id]);
  }
  const copyGroupOf = new Map(
    copies.flatMap((group, index) => group.map((id) => [id, index] as const)),
  );
  for (const group of byName.values()) {
    const [first = ''] = group;
    const copied = copyGroupOf.get(first);
    // Files with one text are named together already.
    if (
      copied === undefined ||
      group.some((id) => copyGroupOf.get(id) !== copied)
    ) {
      groupNote('duplicate-name', [...group].sort(inOrder), () => undefined);
    }
  }

  for (const issue of selection.warnings) {
    const code = ISSUE_NOTES[issue.code];
    if (!code) {
      continue;
    }
    notes.push(issueNote(issue, code, itemsById, slugOf));
  }

  return notes.sort(
    (left, right) =>
      compareText(left.note, right.note) ||
      compareText(left.folderPath.join('/'), right.folderPath.join('/')) ||
      compareText(left.name, right.name) ||
      compareText(left.id, right.id),
  );
}

function compareSelected(
  left: SelectedInventoryItem,
  right: SelectedInventoryItem,
): number {
  return (
    compareText(folderTrail(left), folderTrail(right)) ||
    compareText(left.item.name, right.item.name)
  );
}

/**
 * Documents that share their text, each group once: every document with all
 * those it reaches through a pair. A group opens with the document that
 * pairs with the most others, so that what is said of each is said against
 * the one they have in common.
 */
function duplicateGroups(
  pairs: ReadonlyMap<string, readonly NearDuplicate[]>,
  inOrder: (left: string, right: string) => number,
): string[][] {
  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const id of [...pairs.keys()].sort(inOrder)) {
    if (seen.has(id)) {
      continue;
    }
    const group = [id];
    seen.add(id);
    // The list grows as it is read, until nothing new is reached.
    for (const member of group) {
      for (const { id: other } of pairs.get(member) ?? []) {
        if (!seen.has(other)) {
          seen.add(other);
          group.push(other);
        }
      }
    }
    const paired = (member: string) => pairs.get(member)?.length ?? 0;
    const sorted = group.sort(inOrder);
    const first = sorted.reduce((best, member) =>
      paired(member) > paired(best) ? member : best,
    );
    groups.push([first, ...sorted.filter((member) => member !== first)]);
  }
  return groups;
}

/** How a document relates to the one its group is filed under. */
function relationText(
  duplicate: NearDuplicate | undefined,
  first: string,
): string {
  switch (duplicate?.relation) {
    case 'alike':
      return `Nearly the same text: ${duplicate.similarPercent}% shared`;
    case 'inside':
      return `Holds the whole text of “${first}”`;
    case 'holds':
      return `Its whole text is in “${first}”`;
    case undefined:
      return 'Shares its text with another of these';
  }
}

function notedDocument(
  id: string,
  selected: SelectedInventoryItem | undefined,
  manifest: NotesManifest,
  detail: string | undefined,
): NotedDocument {
  const slug = manifest.documents[id]?.stableSlug;
  return {
    id,
    name: selected?.item.name ?? manifest.documents[id]?.googleName ?? id,
    folderPath: selected ? folderLabels(selected) : [],
    sourceUrl: selected
      ? driveUrl(selected)
      : `https://drive.google.com/open?id=${encodeURIComponent(id)}`,
    ...(slug ? { slug } : {}),
    ...(detail ? { detail } : {}),
  };
}

/**
 * The line a document is held to: that of the nearest folder above it with
 * one of its own, else the project's.
 */
function reviewMonths(
  selected: SelectedInventoryItem,
  review: ReviewLines,
  itemsById: ReadonlyMap<string, SelectedInventoryItem>,
): number {
  const seen = new Set<string>();
  let folderId = selected.parentId;
  while (folderId !== null && !seen.has(folderId)) {
    seen.add(folderId);
    const months = review.folders.get(folderId);
    if (months !== undefined) {
      return months;
    }
    folderId = itemsById.get(folderId)?.parentId ?? null;
  }
  return review.months;
}

/**
 * The same time `months` calendar months before `now`, in UTC, on the last day
 * of that month when it is shorter: a month before 30 March is 28 February,
 * not 2 March.
 */
function monthsBefore(now: Date, months: number): Date {
  const total = now.getUTCFullYear() * 12 + now.getUTCMonth() - months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(now.getUTCDate(), lastDay),
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
      now.getUTCMilliseconds(),
    ),
  );
}

/**
 * When a document was last edited, if that is longer ago than its line. The
 * date, not an age, so the note reads the same on every run until an edit.
 */
function staleDetail(
  record: NoteRecord,
  selected: SelectedInventoryItem,
  review: ReviewLines,
  itemsById: ReadonlyMap<string, SelectedInventoryItem>,
): string | undefined {
  const months = reviewMonths(selected, review, itemsById);
  if (months === 0) {
    return undefined;
  }
  const edited = new Date(record.googleModifiedTime);
  if (edited >= monthsBefore(review.now, months)) {
    return undefined;
  }
  return `Last edited ${edited.toISOString().slice(0, 10)}; this site asks for a review after ${plural(months, 'month')}`;
}

function issueNote(
  issue: InventoryIssue,
  code: NoteCode,
  itemsById: ReadonlyMap<string, SelectedInventoryItem>,
  slugOf: (id: string) => string | undefined,
): ReportNote {
  const selected = itemsById.get(issue.itemId);
  const related = issue.relatedId ? itemsById.get(issue.relatedId) : undefined;
  const detail = related
    ? code === 'duplicate-order'
      ? `Same number as ${quoted(related.item.name)}`
      : `Also a landing document: ${quoted(related.item.name)}`
    : undefined;
  if (selected) {
    return noteFor(selected, code, slugOf(issue.itemId), detail);
  }
  // A configured folder the inventory does not hold: all there is is its ID.
  return {
    id: issue.itemId,
    name: issue.itemId,
    folderPath: [],
    type: 'Folder',
    sourceUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(issue.itemId)}`,
    note: code,
  };
}
