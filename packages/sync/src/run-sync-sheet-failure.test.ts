/**
 * Whatever stops one spreadsheet's conversion holds back that spreadsheet,
 * and the rest of the site is published (ADR-026, ADR-046).
 */
import { createHash } from 'node:crypto';

import { expect, it, vi } from 'vitest';

import { XLSX_MIME_TYPE } from './google/drive-types.js';
import type * as SheetMarkdown from './sheet/sheet-markdown.js';
import { createXlsxFixture } from './test-support/create-xlsx-fixture.js';
import { testSyncContext } from './test-support/project-fixture.js';
import {
  driveItem,
  firstTimestamp,
  readManifest,
  runSync,
  teamInventory,
  temporaryRepositories,
} from './test-support/run-sync-harness.js';

vi.mock('./sheet/sheet-markdown.js', async (original) => ({
  ...(await original<typeof SheetMarkdown>()),
  workbookToMarkdown: () => {
    throw new RangeError('Maximum call stack size exceeded');
  },
}));

const repository = temporaryRepositories('kb-sync-sheet-failure-');

it('holds back a spreadsheet whose conversion fails, naming only the kind of error', async () => {
  const root = await repository();
  const bytes = createXlsxFixture({
    sheets: [{ name: 'Data', cells: { A1: 1 } }],
  });

  const result = await runSync(testSyncContext(root), {
    inventoryResult: teamInventory([
      driveItem('sheet-broken', 'Broken.xlsx', XLSX_MIME_TYPE, 'team', {
        size: String(bytes.byteLength),
        sha256Checksum: createHash('sha256').update(bytes).digest('hex'),
      }),
    ]),
    markdownExporter: {
      exportMarkdown: () =>
        Promise.resolve(new TextEncoder().encode('Alpha body.\n')),
    },
    fileDownloader: { downloadFile: () => Promise.resolve(bytes) },
    now: () => new Date(firstTimestamp),
  });

  expect(result.report.unpublished).toEqual([
    expect.objectContaining({
      id: 'sheet-broken',
      status: 'not-published',
      reason: 'content-rejected',
      detail: 'The spreadsheet could not be converted (RangeError).',
    }),
  ]);
  const manifest = await readManifest(root);
  expect(Object.keys(manifest.documents)).toEqual(['doc-alpha']);
});
