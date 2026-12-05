/**
 * The build's last step on a store project's page shells (ADR-053).
 *
 * Starlight draws the contents column from the headings a page has, and the
 * shell has none of its own: a document's contents list is one of its parts,
 * a plain nested list the renderer wrote. So the build keeps, of each list
 * Starlight drew in the wide and the narrow layout, its first entry, the
 * page's top, and places the contents marker after it, inside an element
 * the platform's stylesheet styles, with Starlight's frame and scripts
 * around them. The shell is no page to list, so it leaves the sitemap. Both
 * are parsed here, at build time, so that the Worker never parses HTML.
 *
 * The shell is built with a sample tree after the groups of the pages the
 * project writes, and with sample previous and next links. The build cuts
 * each into a template of Starlight's own markup, with tokens where the
 * Worker writes a reader's folders and documents, and leaves a slot in its
 * place (`ShellNavigation`). A folder's shell is built with sample rows
 * of its listing, cut the same way (`ShellListing`), with the main marker
 * in the list they leave.
 */
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as cheerio from 'cheerio';

import {
  LISTING_TEMPLATE_TOKENS,
  NAVIGATION_SAMPLE_HREF,
  NAVIGATION_TEMPLATE_TOKENS,
  navigationTemplate,
  navigationToken,
  PAGE_SHELL_KINDS,
  PAGE_SHELL_PATH,
  pageShellMarker,
  pageShellPath,
  pageShellValue,
  OPTIONAL_SITE_SHELL_KINDS,
  SITE_SHELL_KINDS,
  siteShellMarker,
  siteShellPath,
  type PageShellKind,
  type ShellCorpus,
  type ShellHome,
  type ShellListing,
  type ShellNavigation,
} from './page-shell.js';
import { withDocumentsSlots, withHomeSlots } from './home-shell-build.js';

type Selection = ReturnType<cheerio.CheerioAPI>;

/** `found`, which must be one element: Starlight's markup is as expected. */
function one(found: Selection, what: string): Selection {
  if (found.length !== 1) {
    throw new Error(
      `The page shell has ${found.length} ${what}, not one: Starlight's markup changed.`,
    );
  }
  return found;
}

/*
 * Attributes the build adds to mark where the Worker writes one, made
 * tokens once the markup is text: an attribute cannot be a token itself.
 */
const OPEN_MARK = 'data-ctcdocs-open';
const ATTRIBUTES_MARK = 'data-ctcdocs-attributes';

function marked(html: string, mark: string, token: string): string {
  const written = ` ${mark}=""`;
  if (html.split(written).length !== 2) {
    throw new Error(`The page shell's navigation lost its ${mark} mark.`);
  }
  return html.replace(written, token);
}

/**
 * The shell's HTML with the sample tree and the sample previous and next
 * links made slots, and the templates cut from them. A page without
 * previous and next links, as the full index is, has its tree cut alone.
 */
export function withNavigationSlots(html: string): {
  html: string;
  navigation: ShellNavigation;
};
export function withNavigationSlots(
  html: string,
  options: { pagination: false },
): { html: string; navigation: Omit<ShellNavigation, 'previous' | 'next'> };
export function withNavigationSlots(
  html: string,
  { pagination = true }: { pagination?: boolean } = {},
): {
  html: string;
  navigation: Omit<ShellNavigation, 'previous' | 'next'>;
} {
  const $ = cheerio.load(html);
  const persist = one($('sl-sidebar-state-persist'), 'sidebars');
  const top = one(persist.find('ul.top-level'), 'top-level sidebar lists');
  const sampleItem = one(top.children('li').last(), 'sample groups');
  const sampleGroup = one(sampleItem.children('details'), 'sample groups');
  if (
    sampleGroup.children('summary').find('.large').text() !==
    navigationToken('label')
  ) {
    throw new Error(
      "The page shell's sidebar does not end with the sample tree: Starlight's markup changed.",
    );
  }
  const list = one(sampleGroup.children('ul'), 'sample lists');
  const [plain, badged] = list.children('li').toArray();
  if (
    list.children('li').length !== 2 ||
    list.find(`a[href="${NAVIGATION_SAMPLE_HREF}"]`).length !== 2 ||
    plain === undefined ||
    badged === undefined
  ) {
    throw new Error(
      "The page shell's sample tree does not hold its two links: Starlight's markup changed.",
    );
  }

  const badge = one($(badged).find('.sl-badge'), 'sample marks');
  const link = $(plain);
  const anchor = one(link.children('a'), 'sample links');
  anchor
    .attr('href', navigationToken('href'))
    .removeAttr('aria-current')
    .attr(ATTRIBUTES_MARK, '');
  anchor.append(navigationToken('badge'));
  const linkHtml = marked(
    $.html(link),
    ATTRIBUTES_MARK,
    navigationToken('attributes'),
  );

  // The groups before the sample keep their indexes.
  const firstGroup =
    top.find('sl-sidebar-restore').length -
    sampleItem.find('sl-sidebar-restore').length;
  one(sampleGroup.children('sl-sidebar-restore'), 'sample restore points').attr(
    'data-index',
    navigationToken('index'),
  );
  sampleGroup.removeAttr('open').attr(OPEN_MARK, '');
  list.empty().text(navigationToken('entries'));
  const groupHtml = marked(
    $.html(sampleItem),
    OPEN_MARK,
    navigationToken('open'),
  );

  const sampleLinks = new Set(sampleItem.find('a').toArray());
  const links = top
    .find('a')
    .toArray()
    .filter((element) => !sampleLinks.has(element))
    .map((element) => {
      const item = $(element);
      const label = item.children('span').first().text();
      return {
        href: item.attr('href') ?? '',
        title: item.attr('aria-label') || label,
      };
    });
  sampleItem.replaceWith(pageShellMarker('navigation'));
  persist.attr('data-hash', pageShellValue('navigation-hash'));

  const paginated = (rel: 'prev' | 'next', slot: 'previous' | 'next') => {
    const found = one($(`.pagination-links a[rel="${rel}"]`), `${slot} links`);
    found.attr('href', navigationToken('href'));
    one(found.find('.link-title'), `${slot} link titles`).text(
      navigationToken('label'),
    );
    const template = $.html(found);
    found.replaceWith(pageShellMarker(slot));
    return template;
  };

  const tree = {
    group: groupHtml,
    link: linkHtml,
    badge: $.html(badge),
    firstGroup,
    links,
  };
  const navigation: Omit<ShellNavigation, 'previous' | 'next'> &
    Partial<ShellNavigation> = pagination
    ? {
        ...tree,
        previous: paginated('prev', 'previous'),
        next: paginated('next', 'next'),
      }
    : tree;
  for (const [name, tokens] of Object.entries(NAVIGATION_TEMPLATE_TOKENS)) {
    const template =
      navigation[name as keyof typeof NAVIGATION_TEMPLATE_TOKENS];
    if (template !== undefined) {
      navigationTemplate(name, template, tokens);
    }
  }
  return { html: $.html(), navigation };
}

/**
 * A folder shell's HTML with its sample listing made the main slot, and
 * the templates cut from its rows: a folder's, a Google Doc's with a
 * description and another format's (components/MarkdownContent.astro).
 */
export function withListingSlots(html: string): {
  html: string;
  listing: ShellListing;
} {
  const $ = cheerio.load(html);
  const list = one($('ul.section-list'), 'listings');
  const rows = list.children('li').toArray();
  const [folder, page, other] = rows.map((row) => $(row));
  if (
    rows.length !== 3 ||
    folder?.attr('data-kind') !== 'folder' ||
    page?.attr('data-kind') !== 'document' ||
    other?.attr('data-kind') !== 'document' ||
    list.find(`a[href="${NAVIGATION_SAMPLE_HREF}"]`).length !== 3
  ) {
    throw new Error(
      "The folder's shell does not list its three sample rows: the listing's markup changed.",
    );
  }
  for (const row of [folder, page]) {
    one(row.find('a'), 'sample row links').attr(
      'href',
      navigationToken('href'),
    );
  }
  one(folder.find('.section-entry-meta'), 'sample folder counts')
    .removeAttr('data-empty')
    .text(navigationToken('count'));

  const icon = one(page.find('.section-entry-icon'), 'sample glyphs');
  const pageIcon = $.html(icon);
  icon.replaceWith(navigationToken('icon'));
  one(page.find('time'), 'sample dates')
    .attr('datetime', navigationToken('modified'))
    .text(navigationToken('date'));
  const description = one(
    page.find('.section-entry-description'),
    'sample descriptions',
  );
  const descriptionHtml = $.html(description);
  description.replaceWith(navigationToken('description'));

  const listing: ShellListing = {
    folder: $.html(folder),
    document: $.html(page),
    page: pageIcon,
    format: $.html(one(other.find('.section-entry-icon'), 'sample glyphs')),
    description: descriptionHtml,
  };
  for (const [name, tokens] of Object.entries(LISTING_TEMPLATE_TOKENS)) {
    navigationTemplate(name, listing[name as keyof ShellListing], tokens);
  }
  list.empty().append(pageShellMarker('main'));
  return { html: $.html(), listing };
}

/** The shell's HTML with each contents list Starlight drew made a slot. */
export function withContentsSlots(html: string): string {
  const $ = cheerio.load(html);
  const places = [
    { selector: 'starlight-toc > nav > ul', variant: '' },
    {
      selector: 'mobile-starlight-toc .dropdown > ul',
      variant: ' kb-contents-mobile',
    },
  ];
  for (const { selector, variant } of places) {
    const found = $(selector);
    if (found.length !== 1) {
      throw new Error(
        `The page shell has ${found.length} contents lists at "${selector}", not one: Starlight's markup changed.`,
      );
    }
    const top = found.children('li').first();
    if (top.find('a[href="#_top"]').length !== 1) {
      throw new Error(
        `The page shell's contents list at "${selector}" does not start at the page's top: Starlight's markup changed.`,
      );
    }
    top.nextAll().remove();
    found.replaceWith(
      `<div class="kb-contents${variant}">${$.html(found)}${pageShellMarker('contents')}</div>`,
    );
  }
  return $.html();
}

/** A sitemap without the shells' entries. */
export function withoutShells(sitemap: string, siteUrl: string): string {
  const $ = cheerio.load(sitemap, { xml: true });
  const shells = new URL(PAGE_SHELL_PATH, siteUrl).href;
  $('url')
    .filter((_, url) => $(url).children('loc').text().trim().startsWith(shells))
    .remove();
  return $.xml();
}

/** `path`'s text, or `undefined` when there is no such file. */
async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/** Replaces the file at `path` whole. */
async function replaceFile(path: string, text: string): Promise<void> {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}

/** The templates a store project's shells were cut into. */
export interface ShellTemplates {
  readonly navigation: ShellNavigation;
  readonly listing: ShellListing;
  readonly home: ShellHome;
  readonly documents: ShellCorpus;
}

/** The parts of the navigation every shell with a sidebar draws alike. */
function treeOf(navigation: Omit<ShellNavigation, 'previous' | 'next'>) {
  const { group, link, badge, firstGroup, links } = navigation;
  return JSON.stringify({ group, link, badge, firstGroup, links });
}

/** The shell of `kind` with its slots placed, and its templates. */
function placedShell(
  html: string,
  kind: PageShellKind,
): { html: string; navigation: ShellNavigation; listing?: ShellListing } {
  const placed = withNavigationSlots(withContentsSlots(html));
  if (kind !== 'folder') {
    return placed;
  }
  const listed = withListingSlots(placed.html);
  return { ...placed, ...listed };
}

/**
 * Places the slots in the shells the build wrote, if it wrote them, and
 * takes them out of the sitemaps: only a store project builds them, every
 * kind together. Returns the navigation's templates, which every shell
 * draws alike, the folder's listing's and the home page's and the full
 * index's, or `undefined` when there are no shells.
 */
export async function placeShellSlots(
  distRoot: string,
  siteUrl: string | undefined,
): Promise<ShellTemplates | undefined> {
  const pages = await Promise.all(
    PAGE_SHELL_KINDS.map(async (kind) => {
      const path = join(distRoot, pageShellPath(kind), 'index.html');
      return { kind, path, html: await readIfThere(path) };
    }),
  );
  const sites = await Promise.all(
    SITE_SHELL_KINDS.map(async (kind) => {
      const path = join(distRoot, siteShellPath(kind), 'index.html');
      return { kind, path, html: await readIfThere(path) };
    }),
  );
  const required = [
    ...pages,
    ...sites.filter(({ kind }) => !OPTIONAL_SITE_SHELL_KINDS.has(kind)),
  ];
  const built = required.filter((page) => page.html !== undefined);
  if (built.length === 0) {
    return undefined;
  }
  if (built.length !== required.length) {
    throw new Error(
      `The build wrote ${built.length} of the ${required.length} page shells.`,
    );
  }
  /*
   * Every shell is cut before any file is written, so a shell that cannot
   * be cut leaves the build as Astro wrote it.
   */
  const writes: { path: string; html: string }[] = [];
  let navigation: ShellNavigation | undefined;
  let listing: ShellListing | undefined;
  for (const { kind, path, html } of pages) {
    const placed = placedShell(html ?? '', kind);
    if (
      navigation !== undefined &&
      JSON.stringify(placed.navigation) !== JSON.stringify(navigation)
    ) {
      throw new Error('The page shells draw the navigation differently.');
    }
    navigation = placed.navigation;
    listing ??= placed.listing;
    writes.push({ path, html: placed.html });
  }
  if (navigation === undefined || listing === undefined) {
    throw new Error("The build wrote no folder's shell.");
  }
  let home: ShellHome | undefined;
  let documents: ShellCorpus | undefined;
  for (const { kind, path, html } of sites) {
    if (html === undefined) {
      // A shell the build may leave out, and did.
      continue;
    }
    if (kind === 'home') {
      const placed = withHomeSlots(html ?? '');
      home = placed.home;
      writes.push({ path, html: placed.html });
    } else {
      const tree = withNavigationSlots(html, { pagination: false });
      if (treeOf(tree.navigation) !== treeOf(navigation)) {
        throw new Error('The page shells draw the navigation differently.');
      }
      if (kind === 'documents') {
        const placed = withDocumentsSlots(tree.html);
        documents = placed.corpus;
        writes.push({ path, html: placed.html });
      } else {
        // A report page's route drew its main slot itself.
        if (tree.html.split(siteShellMarker('main')).length !== 2) {
          throw new Error(
            `The ${kind} shell does not hold its body's slot once.`,
          );
        }
        writes.push({ path, html: tree.html });
      }
    }
  }
  if (home === undefined || documents === undefined) {
    throw new Error('The build wrote no site shells.');
  }
  for (const { path, html } of writes) {
    await replaceFile(path, html);
  }
  if (siteUrl !== undefined) {
    for (const name of await readdir(distRoot)) {
      if (/^sitemap-\d+\.xml$/u.test(name)) {
        const sitemap = join(distRoot, name);
        await replaceFile(
          sitemap,
          withoutShells(await readFile(sitemap, 'utf8'), siteUrl),
        );
      }
    }
  }
  return { navigation, listing, home, documents };
}
