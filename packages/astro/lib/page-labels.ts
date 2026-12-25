/**
 * What a document of a Git project says of itself (ADR-061), read from its
 * page as the build reads it. A store project's are in its map, where the
 * publisher recorded them by the same function.
 */
import type { ContentHealthConfiguration } from '@ctcstack/ctcdocs-core';
import {
  documentLabels,
  type DocumentLabels,
  readHeader,
} from '@ctcstack/ctcdocs-sync/labels';

export function pageLabels(
  page: {
    readonly title: string;
    /** Whether it is a Google Doc, the one format a header is written in. */
    readonly googleDoc: boolean;
    /** Its Markdown, without its front matter. */
    readonly body: string | undefined;
    /**
     * Whether everyone the labels are shown to may read the page. Where not,
     * only its title is read, which they see already.
     */
    readonly open: boolean;
  },
  rules: ContentHealthConfiguration,
): DocumentLabels | undefined {
  const fields = page.googleDoc && page.open ? rules.header?.fields : undefined;
  return documentLabels(
    {
      title: page.title,
      ...(fields && page.body !== undefined
        ? { header: readHeader(page.body, fields) }
        : {}),
    },
    rules,
  );
}
