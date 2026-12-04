/**
 * The frontmatter of the pages that list the corpus, the home page and the
 * full index (ADR-017), which a Git project builds and a store project's
 * shells are drawn from (ADR-053): one definition, so the two modes name
 * their pages alike.
 */
import { siteConfiguration } from './project';

const { brand } = siteConfiguration;

/** The home page's, whose title and description are the project's. */
export const HOME_FRONTMATTER = {
  title: brand.siteTitle,
  description: brand.siteDescription,
  template: 'splash',
  tableOfContents: false,
  /*
   * An index is a destination, not a step in a sequence. Its "next" link
   * duplicated the entry pinned at the top of the page.
   */
  prev: false,
  next: false,
  /*
   * Starlight composes "<page title> | <site title>", which on this page is
   * the site's name twice. The tab is given the name once.
   */
  head: [{ tag: 'title', content: brand.siteTitle }],
} as const;

/**
 * The full index's. The title is the platform's rather than the project's:
 * it names the page's function, not the deployment.
 */
export const FULL_INDEX_FRONTMATTER = {
  title: 'All documents',
  description:
    'Every document published to this site, grouped by the folder it comes from.',
  tableOfContents: false,
  // An index is a destination rather than a step in a sequence.
  prev: false,
  next: false,
} as const;
