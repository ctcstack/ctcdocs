import { describe, expect, it } from 'vitest';

import { planFromStore } from '../planning/store-plan.js';
import type { PublishedManifest } from '../store/manifest.js';
import {
  BASE,
  common,
  firstPublish,
  select,
} from '../test-support/store-plan-fixture.js';
import { storeSyncReport } from './report.js';

describe('storeSyncReport', () => {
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
});
