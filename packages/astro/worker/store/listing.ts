/**
 * A folder's listing in a store project (ADR-053): the rows of its page a
 * reader may read, drawn into the templates the build cut from the
 * platform's own listing (lib/page-shell-build.ts).
 *
 * A document is listed when the reader may read it, with its description,
 * and a folder while it holds one, with how many it holds for them, so no
 * title, description or count of one they may not read appears. The
 * templates are filled, never parsed: labels and addresses are written
 * escaped, as text. Web-standard only.
 */
import {
  editedDateLabel,
  LISTING_TEMPLATE_TOKENS,
  navigationTemplate,
  type NavigationTemplate,
  type ShellListing,
} from '../../lib/page-shell.js';
import { documentCountLabel } from '../../lib/section-listing.js';
import { fill } from './navigation.js';
import { escaped } from '../../lib/text.js';
import type { ListingEntry } from './view.js';

/** The listing's templates, each cut at its tokens. */
export type ListingTemplates = Readonly<
  Record<keyof ShellListing, NavigationTemplate>
>;

/**
 * The build's templates, each cut at its tokens. A template that holds a
 * token it should not, or lacks one, means the build and this Worker are
 * not of one release.
 */
export function listingTemplates(listing: ShellListing): ListingTemplates {
  const cut = (name: keyof ShellListing) =>
    navigationTemplate(name, listing[name], LISTING_TEMPLATE_TOKENS[name]);
  return {
    folder: cut('folder'),
    document: cut('document'),
    page: cut('page'),
    format: cut('format'),
    description: cut('description'),
  };
}

/**
 * The rows of `entries` a reader who may read the classes `mayRead`
 * admits, drawn.
 */
export function drawListing(
  templates: ListingTemplates,
  entries: readonly ListingEntry[],
  mayRead: (cls: string) => boolean,
): string {
  const readable = new Map<string, boolean>();
  const reads = (cls: string) => {
    let found = readable.get(cls);
    if (found === undefined) {
      found = mayRead(cls);
      readable.set(cls, found);
    }
    return found;
  };
  let html = '';
  for (const entry of entries) {
    if (entry.kind === 'folder') {
      let count = 0;
      for (const [cls, documents] of entry.counts) {
        count += reads(cls) ? documents : 0;
      }
      if (count > 0) {
        html += fill(templates.folder, {
          href: escaped(entry.href),
          label: escaped(entry.label),
          count: escaped(documentCountLabel(count)),
        });
      }
    } else if (reads(entry.class)) {
      html += fill(templates.document, {
        href: escaped(entry.href),
        icon:
          entry.format === 'google-doc'
            ? fill(templates.page, {})
            : fill(templates.format, { format: escaped(entry.format) }),
        label: escaped(entry.label),
        modified: escaped(new Date(entry.modified).toISOString()),
        date: escaped(editedDateLabel(entry.modified)),
        description:
          entry.description === undefined
            ? ''
            : fill(templates.description, {
                text: escaped(entry.description),
              }),
      });
    }
  }
  return html;
}
