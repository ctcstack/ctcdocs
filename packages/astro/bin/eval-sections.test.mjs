import assert from 'node:assert/strict';
import test from 'node:test';

import {
  bm25,
  chunkSpan,
  proposedSection,
  sectionsOf,
  sectionsSpanned,
  words,
} from './eval-sections.mjs';

const document = [
  'Before any section.',
  '',
  '## Leave requests',
  '',
  'Leave is requested in the HR portal.',
  '',
  '### Approval',
  '',
  'A manager approves it.',
  '',
  '## Отпуск',
  '',
  'Заявление подаётся в портале.',
  '',
  '## Leave requests',
  '',
  'A second section of the same name.',
  '',
].join('\n');

test('cuts a document at its second-level headings, deeper ones kept inside', () => {
  const sections = sectionsOf(document);
  assert.deepEqual(
    sections.map(({ anchor, heading }) => [anchor, heading]),
    [
      ['', ''],
      ['leave-requests', 'Leave requests'],
      ['отпуск', 'Отпуск'],
      // The page's slugger numbers a repeated heading, counting the deeper ones.
      ['leave-requests-1', 'Leave requests'],
    ],
  );
  const leave = document.slice(sections[1].start, sections[1].end);
  assert.ok(leave.startsWith('## Leave requests'));
  assert.ok(leave.includes('### Approval'));
  assert.equal(sections.at(-1).end, document.length);
  // Sections cover the document end to end.
  for (let at = 1; at < sections.length; at += 1) {
    assert.equal(sections[at].start, sections[at - 1].end);
  }
});

test('leaves out a blank opening and reads a document without sections as one', () => {
  assert.deepEqual(
    sectionsOf('\n\n## Only\n\nText.\n').map((section) => section.anchor),
    ['only'],
  );
  assert.deepEqual(sectionsOf('Just text.\n'), [
    { anchor: '', heading: '', start: 0, end: 11 },
  ]);
});

test('does not take a heading inside a code block for a section', () => {
  const text = 'Intro.\n\n```\n## not a heading\n```\n\n## Real\n\nBody.\n';
  assert.deepEqual(
    sectionsOf(text).map((section) => section.anchor),
    ['', 'real'],
  );
});

test('places a chunk in its document, and the sections it spans', () => {
  const sections = sectionsOf(document);
  const chunk = 'A manager approves it.\n\n## Отпуск\n\nЗаявление';
  const span = chunkSpan(document, chunk);
  assert.ok(span);
  assert.deepEqual(sectionsSpanned(sections, span), [
    'leave-requests',
    'отпуск',
  ]);
  assert.equal(chunkSpan(document, 'Text the index rewrote.'), undefined);
  // A head that recurs is placed where the whole chunk fits.
  const repeated =
    'Same header.\n\nFirst body.\n\nSame header.\n\nSecond body.\n';
  assert.deepEqual(chunkSpan(repeated, 'Same header.\n\nSecond body.'), {
    start: 27,
    end: 53,
  });
  // A tail that recurs, as a closing line repeated in every section does,
  // is placed where the whole chunk ends, not at its first repeat.
  const closing =
    'Handled by staff: the assistant collects the order number and the photos, then hands off without promising anything.';
  const boilerplate = [
    '## First',
    `One.\n\n${closing}`,
    '## Second',
    `${'Two words. '.repeat(12)}\n\n${closing}`,
    '## Third',
    `Three.\n\n${closing}`,
    '',
  ].join('\n\n');
  const spanning = boilerplate.slice(0, boilerplate.indexOf('## Third')).trim();
  assert.deepEqual(chunkSpan(boilerplate, spanning), {
    start: 0,
    end: spanning.length,
  });
  assert.equal(chunkSpan(document, '   '), undefined);
});

test('ranks sections by BM25, the same way on every run', () => {
  const index = bm25([
    { id: 'b', anchor: 'x', text: 'leave portal leave' },
    { id: 'a', anchor: 'y', text: 'payroll calendar' },
    { id: 'a', anchor: 'z', text: 'leave' },
  ]);
  const hits = index.search('Leave portal?');
  assert.deepEqual(
    hits.map((hit) => `${hit.id}#${hit.anchor}`),
    ['b#x', 'a#z'],
  );
  assert.deepEqual(index.search('nothing here'), []);
  // Equal scores keep the order of their ids and anchors.
  const tied = bm25([
    { id: 'b', anchor: '', text: 'same' },
    { id: 'a', anchor: '', text: 'same' },
  ]).search('same');
  assert.deepEqual(
    tied.map((hit) => hit.id),
    ['a', 'b'],
  );
  assert.deepEqual(words('Ёлка, HR-портал 2026'), [
    'ёлка',
    'hr',
    'портал',
    '2026',
  ]);
});

test('proposes the section that holds the most answer words', () => {
  assert.deepEqual(proposedSection(document, ['missing', 'hr  PORTAL']), {
    anchor: 'leave-requests',
    heading: 'Leave requests',
    answer: 'hr  PORTAL',
  });
  // "section" also opens the document; the later one holds both words.
  assert.deepEqual(proposedSection(document, ['section', 'same name']), {
    anchor: 'leave-requests-1',
    heading: 'Leave requests',
    answer: 'section, same name',
  });
  // The opening text gives way to a headed section that holds as many.
  assert.equal(proposedSection(document, ['before any section']).anchor, '');
  assert.equal(
    proposedSection('Intro on leave.\n\n## Leave\n\nLeave rules.\n', ['leave'])
      .anchor,
    'leave',
  );
  assert.equal(proposedSection(document, ['missing']), undefined);
});
