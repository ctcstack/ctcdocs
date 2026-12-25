/**
 * The sample corpus a store project's site shells are built with (ADR-053):
 * the home page's and the full index's own components draw it, and the
 * build cuts what they drew into the templates the site Worker fills for
 * each reader (lib/home-shell-build.ts).
 *
 * It holds one of each thing the templates are cut from: a folder with a
 * description, and one without, whose card previews its documents; a
 * Google Doc and a document of another format in each list; and a row
 * with folders below its group's and a marked status. Its words name no document. Web-standard
 * only.
 */
import { NAVIGATION_SAMPLE_HREF } from './page-shell.js';
import type { Corpus, CorpusDocument, CorpusGroup } from './corpus-types.js';

/** When every sample document was edited. */
const SAMPLE_MODIFIED = new Date('2026-01-01T00:00:00.000Z');

/** The words of the samples, which the build finds the samples by. */
export const SAMPLE_TEXT = {
  page: 'ctcdocs-sample-page',
  format: 'ctcdocs-sample-format',
  described: 'ctcdocs-sample-described',
  previewed: 'ctcdocs-sample-previewed',
  description: 'ctcdocs-sample-description',
  qualifier: 'ctcdocs-sample-qualifier',
  status: 'ctcdocs-sample-status',
  start: 'ctcdocs-sample-start',
} as const;

const document = (
  title: string,
  folder: string,
  format: CorpusDocument['format'],
  qualifier?: string,
  labels?: CorpusDocument['labels'],
): CorpusDocument => ({
  description: undefined,
  folder,
  format,
  href: NAVIGATION_SAMPLE_HREF,
  labels,
  modified: SAMPLE_MODIFIED,
  openToMembers: true,
  qualifier,
  slug: NAVIGATION_SAMPLE_HREF.slice(1, -1),
  subfolder: qualifier,
  title,
});

const group = (
  label: string,
  description: string | undefined,
  documents: CorpusDocument[],
): CorpusGroup => ({
  addressedInIndex: false,
  description,
  documents,
  href: NAVIGATION_SAMPLE_HREF,
  id: label,
  label,
});

const page = document(SAMPLE_TEXT.page, SAMPLE_TEXT.described, 'google-doc');
const format = document(
  SAMPLE_TEXT.format,
  SAMPLE_TEXT.previewed,
  'pdf',
  SAMPLE_TEXT.qualifier,
  { status: SAMPLE_TEXT.status, mark: 'review' },
);
const second = document(SAMPLE_TEXT.page, SAMPLE_TEXT.previewed, 'google-doc');

/** The sample corpus. */
export const SAMPLE_CORPUS: Corpus = {
  documentCount: 3,
  groups: [
    group(SAMPLE_TEXT.described, SAMPLE_TEXT.description, [page]),
    group(SAMPLE_TEXT.previewed, undefined, [format, second]),
  ],
  latestChange: SAMPLE_MODIFIED,
  recent: [page, format, second],
};
