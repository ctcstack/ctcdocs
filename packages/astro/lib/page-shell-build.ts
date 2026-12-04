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
 */
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as cheerio from 'cheerio';

import {
  PAGE_SHELL_KINDS,
  PAGE_SHELL_PATH,
  pageShellMarker,
  pageShellPath,
} from './page-shell.js';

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

/**
 * Places the contents slots in the shells the build wrote, if it wrote
 * them, and takes them out of the sitemaps: only a store project builds
 * them, every kind together.
 */
export async function placeShellContents(
  distRoot: string,
  siteUrl: string | undefined,
): Promise<boolean> {
  const pages = await Promise.all(
    PAGE_SHELL_KINDS.map(async (kind) => {
      const path = join(distRoot, pageShellPath(kind), 'index.html');
      return { path, html: await readIfThere(path) };
    }),
  );
  const built = pages.filter((page) => page.html !== undefined);
  if (built.length === 0) {
    return false;
  }
  if (built.length !== pages.length) {
    throw new Error(
      `The build wrote ${built.length} of the ${pages.length} page shells.`,
    );
  }
  for (const { path, html } of pages) {
    await replaceFile(path, withContentsSlots(html ?? ''));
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
  return true;
}
