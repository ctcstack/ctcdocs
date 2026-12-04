/**
 * The build's last step on a store project's page shell (ADR-053).
 *
 * Starlight draws the contents column from the headings a page has, and the
 * shell has none of its own: a document's contents list is one of its parts,
 * a plain nested list the renderer wrote. So the build replaces each list
 * Starlight drew, in the wide and the narrow layout, with the contents
 * marker, inside an element the platform's stylesheet styles, and keeps
 * Starlight's frame around it with its scripts. The shell is parsed here, at
 * build time, so that the Worker never parses HTML.
 */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as cheerio from 'cheerio';

import { PAGE_SHELL_PATH, pageShellMarker } from './page-shell.js';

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
    found.replaceWith(
      `<div class="kb-contents${variant}">${pageShellMarker('contents')}</div>`,
    );
  }
  return $.html();
}

/**
 * Places the contents slots in the shell the build wrote, if it wrote one:
 * only a store project builds it. The file is replaced whole.
 */
export async function placeShellContents(distRoot: string): Promise<boolean> {
  const path = join(distRoot, PAGE_SHELL_PATH, 'index.html');
  let html: string;
  try {
    html = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
  const temporary = `${path}.tmp`;
  await writeFile(temporary, withContentsSlots(html));
  await rename(temporary, path);
  return true;
}
