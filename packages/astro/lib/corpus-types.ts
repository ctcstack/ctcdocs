/**
 * The corpus the home page and the full index list, apart from the code
 * that reads it from the build (`corpus.ts`), so that a store project's
 * sample corpus (`home-sample.ts`) needs no Astro module.
 */
import type { DocumentFormat } from '@ctcstack/ctcdocs-core/document-format';

export type CorpusDocument = {
  description: string | undefined;
  folder: string;
  /** What the page publishes, for the glyph a list draws before it. */
  format: DocumentFormat;
  href: string;
  modified: Date | undefined;
  /** Whether every signed-in member may read it (ADR-039). */
  openToMembers: boolean;
  /** Sub-folder path, when the document sits deeper than the top level. */
  qualifier: string | undefined;
  /** The page's address, as the sidebar names it. */
  slug: string;
  title: string;
};

export type CorpusGroup = {
  description: string | undefined;
  documents: CorpusDocument[];
  /** Anchor of this group's heading in the full index below. */
  id: string;
  label: string;
  /**
   * Where the folder itself leads: its own page when one is generated, and
   * otherwise this group's heading in the index on this page.
   */
  href: string;
  /**
   * Whether this group's heading in the full index is the folder's address:
   * a Drive folder with no page of its own. Its name is then searchable there,
   * because nowhere else indexes it (ADR-036).
   */
  addressedInIndex: boolean;
};

export type Corpus = {
  documentCount: number;
  groups: CorpusGroup[];
  latestChange: Date | undefined;
  /** Every document, most recently edited first. */
  recent: CorpusDocument[];
};
