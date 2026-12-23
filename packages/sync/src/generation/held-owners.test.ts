import type { AccessConfiguration, HeaderRule } from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import type { DocumentInspector } from '../conversion/convert-document.js';
import { GOOGLE_DRIVE_DOCUMENT_MIME_TYPE } from '../google/drive-types.js';
import type { SourceStructuralElement } from '../titles/source-title.js';
import { ACCESS } from '../test-support/assemble-fixture.js';
import { withHeldOwners } from './held-owners.js';

const RULE: HeaderRule = {
  fields: [{ name: 'Type' }, { name: 'Status' }, { name: 'Owner' }],
  owner: 'Owner',
};

const text = (content: string, namedStyleType = 'NORMAL_TEXT') => ({
  paragraph: {
    paragraphStyle: { namedStyleType },
    elements: [{ textRun: { content } }],
  },
});
const table = (...rows: string[][]): SourceStructuralElement => ({
  table: {
    tableRows: rows.map((cells) => ({
      tableCells: cells.map((cell) => ({ content: [text(cell)] })),
    })),
  },
});

const held = (id = 'doc') => ({
  id,
  mimeType: GOOGLE_DRIVE_DOCUMENT_MIME_TYPE,
  status: 'not-published' as const,
});

function inspectorOf(
  openings: Record<string, readonly SourceStructuralElement[]>,
  read: string[] = [],
): DocumentInspector {
  return {
    inspectDocument: () => Promise.reject(new Error('Not asked for.')),
    readOpening(fileId) {
      read.push(fileId);
      const opening = openings[fileId];
      return opening
        ? Promise.resolve(opening)
        : Promise.reject(new Error('Google would not open it.'));
    },
  };
}

async function ownerOf(
  opening: readonly SourceStructuralElement[],
  hasSecret: (fileId: string, line: string) => boolean = () => false,
) {
  const [item] = await withHeldOwners({
    items: [held()],
    rule: RULE,
    access: ACCESS,
    inspector: inspectorOf({ doc: opening }),
    hasSecret,
  });
  return item?.owner;
}

describe('the owner of a document the site does not show', () => {
  it.each<[string, SourceStructuralElement[]]>([
    [
      'a paragraph for each line, after a title and an empty one',
      [
        { ...text('Weekly report\n', 'TITLE') },
        text('\n'),
        text('Type: Guide\n'),
        text('Owner: Kim\n'),
      ],
    ],
    ['one paragraph with soft breaks', [text('Type: Guide\vOwner: Kim\n')]],
    ['one line', [text('Type: Guide · Owner: Kim · Status: Active\n')]],
    [
      'a table of names and values',
      [table(['Type:\n', 'Guide\n'], ['Owner\n', 'Kim\n'])],
    ],
    ['a table that frames the lines', [table(['Type: Guide\vOwner: Kim\n'])]],
    [
      'a chip that names a person',
      [
        {
          paragraph: {
            elements: [
              { textRun: { content: 'Owner: ' } },
              {
                person: {
                  personProperties: { name: 'Kim', email: 'kim@example.com' },
                },
              },
              { textRun: { content: '\n' } },
            ],
          },
        },
      ],
    ],
    [
      'a chip with a chosen value',
      [
        {
          paragraph: {
            elements: [
              { textRun: { content: 'Owner: \ue907' } },
              { dropdown: { dropdownProperties: { displayValue: 'Kim' } } },
            ],
          },
        },
      ],
    ],
  ])('is read from %s', async (_form, opening) => {
    await expect(ownerOf(opening)).resolves.toBe('Kim');
  });

  it.each<[string, SourceStructuralElement[]]>([
    ['no header', [text('The owner: whoever wrote it.\n')]],
    [
      'a header that names no one',
      [text('Type: Guide\n'), text('Owner: TBD\n')],
    ],
    ['a heading in place of a line', [text('Owner: Kim\n', 'HEADING_2')]],
    [
      'a header that starts too late',
      [
        ...Array.from({ length: 12 }, () => text('Body.\n')),
        text('Owner: Kim\n'),
      ],
    ],
    ['nothing in it', []],
  ])('is no one with %s', async (_form, opening) => {
    await expect(ownerOf(opening)).resolves.toBeNull();
  });

  it('is left out when its whole line has a secret scan finding', async () => {
    const secret = `${'x'.repeat(80)}-secret`;
    const lines: string[] = [];
    const owner = await ownerOf([text(`Owner: ${secret}\n`)], (_id, line) => {
      lines.push(line);
      return line.includes('-secret');
    });
    expect(lines).toEqual([`Owner: ${secret}`]);
    expect(owner).toBeUndefined();
  });

  it('is left out once reading the others took too long', async () => {
    const read: string[] = [];
    const openings = { a: [text('Owner: Kim\n')], b: [text('Owner: Alex\n')] };
    const items = [held('a'), held('b')];
    await expect(
      withHeldOwners({
        items,
        rule: RULE,
        access: ACCESS,
        inspector: inspectorOf(openings, read),
        hasSecret: () => false,
        now: () => read.length * 60_000,
      }),
    ).resolves.toEqual([{ ...held('a'), owner: 'Kim' }, items[1]]);
    expect(read).toEqual(['a']);
  });

  it('is asked only of a Google Doc the site shows no version of', async () => {
    const read: string[] = [];
    const items = [
      held('unreadable'),
      held('doc'),
      { ...held('older-version'), status: 'out-of-date' as const },
      { ...held('word'), mimeType: 'application/msword' },
    ];
    const inspector = inspectorOf({ doc: [text('Owner: Kim\n')] }, read);
    const hasSecret = () => false;

    await expect(
      withHeldOwners({
        items,
        rule: RULE,
        access: ACCESS,
        inspector,
        hasSecret,
      }),
    ).resolves.toEqual([
      items[0],
      { ...held('doc'), owner: 'Kim' },
      items[2],
      items[3],
    ]);
    expect(read).toEqual(['unreadable', 'doc']);

    // A project that names no owner line has none to read, and one without
    // access rules would show it to every reader.
    read.length = 0;
    for (const [rule, access] of [
      [undefined, ACCESS],
      [{ fields: RULE.fields }, ACCESS],
      [RULE, undefined],
    ] satisfies [HeaderRule | undefined, AccessConfiguration | undefined][]) {
      await expect(
        withHeldOwners({ items, rule, access, inspector, hasSecret }),
      ).resolves.toEqual(items);
    }
    expect(read).toEqual([]);
  });
});
