import { describe, expect, it } from 'vitest';

import { planFromStore } from '../planning/store-plan.js';
import type { PublishedManifest } from '../store/manifest.js';
import { SETTINGS } from '../test-support/publisher-run-fixture.js';
import {
  BASE,
  common,
  firstPublish,
  item,
  select,
} from '../test-support/store-plan-fixture.js';
import { readPage, storeSyncReport } from './report.js';

const ORIGINS = SETTINGS.siteOrigins;
const { rules: RULES } = SETTINGS.contentHealth;

describe('storeSyncReport', () => {
  it('checks the project’s rules, and carries owners and drafts', () => {
    const { store: manifest } = firstPublish(BASE);
    const rules = {
      header: { fields: [{ name: 'Owner' }], owner: 'Owner' },
      bankAccounts: true,
    };
    const drafts = { label: 'Drafts', found: true, files: [] };
    const report = storeSyncReport({
      generatedAt: '2026-12-03T10:00:00.000Z',
      previous: manifest,
      manifest,
      listed: select(BASE),
      plan: planFromStore({ ...common(BASE), manifest, missing: [] }),
      exported: 0,
      pages: new Map([
        ['doc-a', readPage('Owner: Kim\n', ORIGINS, rules)],
        [
          'doc-b',
          readPage('Pay to DE89 3704 0044 0532 0130 00.\n', ORIGINS, rules),
        ],
      ]),
      imageBytes: new Map(),
      settings: {
        ...SETTINGS,
        contentHealth: { rules, landingTitles: ['Overview'] },
      },
      drafts,
    });

    expect(report.owners).toEqual({ 'doc-a': 'Kim', 'doc-b': null });
    expect(report.drafts).toEqual(drafts);
    expect(
      report.notes
        .filter(({ note }) =>
          ['bank-account', 'header-incomplete'].includes(note),
        )
        .map(({ id, note }) => [id, note]),
    ).toEqual([
      ['doc-b', 'bank-account'],
      ['doc-b', 'header-incomplete'],
    ]);
    expect(JSON.stringify(report)).not.toContain('3704');
  });

  it('reads a store manifest’s missing parts, waiting readers and removals as the sync does', () => {
    const previous = firstPublish(BASE).store;
    const { 'doc-a': alpha, 'doc-b': beta } = previous.documents;
    if (!alpha || !beta) {
      throw new Error('The fixture publishes doc-a and doc-b.');
    }
    const manifest: PublishedManifest = {
      ...previous,
      documents: {
        // A PDF too large for the site, and with a password.
        'doc-a': {
          ...alpha,
          format: 'pdf',
          exportMode: 'pdf',
          contentHash: `sha256:${'2'.repeat(64)}`,
          warnings: ['pdf:not_on_site', 'pdf:password'],
        },
        // A spreadsheet cut short and with charts, moved where a rule
        // would widen its readers.
        'doc-b': {
          ...beta,
          format: 'sheet',
          exportMode: 'sheet',
          warnings: ['sheet:charts', 'sheet:truncated'],
          readers: {
            ...beta.readers,
            held: { chain: ['root'], rules: '0123456789abcdef' },
          },
        },
        // doc-c is gone.
      },
    };

    const report = storeSyncReport({
      generatedAt: '2026-12-03T10:00:00.000Z',
      previous,
      manifest,
      listed: select(BASE),
      plan: planFromStore({
        ...common(BASE),
        manifest: previous,
        missing: [],
      }),
      exported: 1,
      pages: new Map(),
      imageBytes: new Map(),
      settings: SETTINGS,
    });

    expect(report.summary).toMatchObject({
      exported: 1,
      added: 0,
      changed: 1,
      unchanged: 1,
      removed: 1,
      incomplete: 5,
      notPublished: 0,
      outOfDate: 0,
      published: { googleDocs: 0, pdfs: 1, sheets: 1, media: 0 },
      conversion: { markdown: 0, html: 0 },
    });
    const listed = report.unpublished.map((item) => ({
      id: item.id,
      reason: item.reason,
      detail: item.detail,
      slug: item.slug,
    }));
    expect(listed).toEqual(
      expect.arrayContaining([
        { id: 'doc-a', reason: 'pdf-over-site-limit', slug: alpha.address },
        {
          id: 'doc-a',
          reason: 'pdf-no-text',
          detail: 'It is protected with a password.',
          slug: alpha.address,
        },
        { id: 'doc-b', reason: 'sheet-truncated', slug: beta.address },
        {
          id: 'doc-b',
          reason: 'sheet-not-shown',
          detail: 'It has charts.',
          slug: beta.address,
        },
        { id: 'doc-b', reason: 'readers-widened', slug: beta.address },
      ]),
    );
    expect(report.unpublished).toHaveLength(5);
    expect(
      report.unpublished.every((item) => item.status === 'incomplete'),
    ).toBe(true);
  });

  it('notes what the published pages show, measured from the bucket as the sync measures its output', () => {
    const items = [
      ...BASE,
      item('zip-1', 'Templates.zip', 'root', 'application/zip'),
    ];
    const previous = firstPublish(items).store;
    const {
      'doc-a': alpha,
      'doc-b': beta,
      'doc-c': gamma,
    } = previous.documents;
    if (!alpha || !beta || !gamma) {
      throw new Error('The fixture publishes three documents.');
    }
    const manifest: PublishedManifest = {
      ...previous,
      documents: {
        'doc-a': {
          ...alpha,
          objects: { ...alpha.objects, characters: 50_000 },
        },
        'doc-b': { ...beta, googleModifiedTime: '2024-01-15T10:00:00.000Z' },
        // Its typed links reach an archive and a published page, so the
        // link it was warned of is no work for an editor (ADR-054).
        'doc-c': {
          ...gamma,
          description: 'Where the templates are.',
          warnings: ['link:outside_site'],
        },
      },
    };
    const shared = Array.from(
      { length: 80 },
      (_, index) => `word${String(index)}`,
    ).join(' ');
    const report = storeSyncReport({
      generatedAt: '2026-12-03T10:00:00.000Z',
      previous,
      manifest,
      listed: select(items),
      plan: planFromStore({
        ...common(items),
        manifest: previous,
        missing: [],
      }),
      exported: 0,
      pages: new Map([
        ['doc-a', readPage(`${shared}\n`, ORIGINS, RULES)],
        ['doc-b', readPage(`${shared}\n`, ORIGINS, RULES)],
        [
          'doc-c',
          readPage(
            'Download [the templates](https://drive.google.com/file/d/zip-1/view)' +
              ' beside [Alpha](https://docs.google.com/document/d/doc-a/edit).\n',
            ORIGINS,
            RULES,
          ),
        ],
      ]),
      imageBytes: new Map([['doc-c', [3_000_000, 100]]]),
      settings: SETTINGS,
    });

    const notes = report.notes.map((note) => `${note.id} ${note.note}`);
    expect(notes.sort()).toEqual([
      'doc-a document-long',
      'doc-a document-near-duplicate',
      'doc-a summary-missing',
      'doc-b document-stale',
      'doc-b summary-missing',
      'doc-c image-large',
    ]);
    expect(report.summary.notes).toBe(6);
    expect(report.documentLengths).toMatchObject({
      largeDocumentCharacters: SETTINGS.notes.largeDocumentCharacters,
      fetchCharacters: SETTINGS.notes.fetchCharacters,
    });
    // An archive a page hands out is not work for an editor (ADR-054).
    expect(report.unpublished).toEqual([
      expect.objectContaining({ id: 'zip-1', reason: 'archive-linked' }),
    ]);
  });
});
