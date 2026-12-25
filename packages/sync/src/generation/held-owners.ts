/**
 * Who answers for a Google Doc the site does not show (ADR-061), such as one
 * too large to export. The site has no text to read its header from, so its
 * opening is read from Google Docs when the report is written.
 *
 * The one thing kept of it is the owner's name, and only once the secret
 * scan has read the line it stands on: nothing else scanned the document.
 * What cannot be read is left out, and never stops a run.
 */
import type { AccessConfiguration, HeaderRule } from '@ctcstack/ctcdocs-core';

import type { DocumentInspector } from '../conversion/convert-document.js';
import { GOOGLE_DRIVE_DOCUMENT_MIME_TYPE } from '../google/drive-types.js';
import type { SourceStructuralElement } from '../titles/source-title.js';
import {
  HEADER_BLOCKS,
  headerOf,
  rowLine,
} from '../markdown/document-header.js';
import { documentOwner } from './document-labels.js';
import type { UnpublishedItem } from './unpublished.js';

/**
 * How long a run reads openings before it leaves the rest without an owner.
 * The report waits for them, and a publisher's step may not run for long.
 */
const READING_LIMIT_MILLISECONDS = 60_000;

type Paragraph = NonNullable<SourceStructuralElement['paragraph']>;

/** What Google puts in a run's text where something other than text stands. */
const NOT_TEXT = /\ue907/gu;

function paragraphText(paragraph: Paragraph): string {
  return (paragraph.elements ?? [])
    .map(
      ({ textRun, person, dropdown }) =>
        textRun?.content ??
        person?.personProperties?.name ??
        person?.personProperties?.email ??
        dropdown?.dropdownProperties?.displayValue ??
        '',
    )
    .join('')
    .replace(NOT_TEXT, '');
}

/** A paragraph's lines: a soft break in it arrives as a vertical tab. */
const paragraphLines = (paragraph: Paragraph) =>
  paragraphText(paragraph).split(/[\n\v]/u);

/**
 * The lines of a block, as its published text would give them, or
 * `undefined` for an empty paragraph, which the published text leaves out.
 */
function elementLines(element: SourceStructuralElement): string[] | undefined {
  const { paragraph, table } = element;
  if (paragraph) {
    const lines = paragraphLines(paragraph);
    const style = paragraph.paragraphStyle?.namedStyleType ?? '';
    if (lines.some((line) => line.trim())) {
      return /^(?:TITLE|HEADING_\d)$/u.test(style) ? [] : lines;
    }
    return paragraph.elements?.some((part) => part.inlineObjectElement)
      ? []
      : undefined;
  }
  return table?.tableRows?.flatMap((row) => {
    const cells = (row.tableCells ?? []).map((cell) =>
      (cell.content ?? []).flatMap((block) =>
        block.paragraph ? paragraphLines(block.paragraph) : [],
      ),
    );
    const [name, value] = cells;
    // One cell is a frame around the lines in it.
    return name && value
      ? [rowLine(name.join(' ').trim(), value.join(' ').trim())]
      : (name ?? []);
  });
}

function openingBlocks(content: readonly SourceStructuralElement[]) {
  const blocks: string[][] = [];
  for (const element of content) {
    const lines = elementLines(element);
    if (lines) {
      blocks.push(lines);
    }
    if (blocks.length === HEADER_BLOCKS) {
      break;
    }
  }
  return blocks;
}

/**
 * The unpublished list with the owner of each Google Doc the site shows no
 * version of; `null` for one whose header names no one. One document is read
 * at a time: there are few, and one may be large.
 */
export async function withHeldOwners<
  TItem extends Pick<UnpublishedItem, 'id' | 'mimeType' | 'status'>,
>(input: {
  readonly items: readonly TItem[];
  readonly rule: HeaderRule | undefined;
  /**
   * The site's access rules. Without them every reader opens the page, and
   * the text of a document that is not on the site is not theirs to read.
   */
  readonly access: AccessConfiguration | undefined;
  readonly inspector: DocumentInspector;
  /** Whether the secret scan finds anything in a line of a document. */
  readonly hasSecret: (
    fileId: string,
    line: string,
  ) => boolean | Promise<boolean>;
  readonly now?: () => number;
}): Promise<(TItem & { owner?: string | null })[]> {
  const { inspector, hasSecret, now = Date.now } = input;
  const rule = input.access ? input.rule : undefined;
  const started = now();
  const field = rule?.owner;
  const items: (TItem & { owner?: string | null })[] = [];
  for (const item of input.items) {
    let owner: string | null | undefined;
    if (
      rule &&
      field !== undefined &&
      inspector.readOpening &&
      item.status === 'not-published' &&
      item.mimeType === GOOGLE_DRIVE_DOCUMENT_MIME_TYPE &&
      now() - started < READING_LIMIT_MILLISECONDS
    ) {
      try {
        const header = headerOf(
          openingBlocks(await inspector.readOpening(item.id)),
          rule.fields,
        );
        owner = documentOwner(header, rule);
        // The whole line: what is kept of a long one is cut short.
        const line = rowLine(field, header.get(field) ?? '');
        if (owner !== null && (await hasSecret(item.id, line))) {
          owner = undefined;
        }
      } catch {
        // Not opened, or not scanned: the page names no owner for it.
        owner = undefined;
      }
    }
    items.push(owner === undefined ? item : { ...item, owner });
  }
  return items;
}
