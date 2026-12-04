import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  placeShellContents,
  withContentsSlots,
  withoutShells,
} from './page-shell-build.js';
import {
  PAGE_SHELL_KINDS,
  pageShellMarker,
  pageShellPath,
  type PageShellKind,
} from './page-shell.js';

/** The two contents lists Starlight draws, as it nests them. */
const STARLIGHT_TOC = [
  '<html><head></head><body>',
  '<mobile-starlight-toc><nav><details><summary>On this page</summary>',
  '<div class="dropdown"><ul class="isMobile"><li><a href="#_top"><span>Overview</span></a></li><li><a href="#contents"><span>Contents</span></a></li></ul></div>',
  '</details></nav></mobile-starlight-toc>',
  '<starlight-toc><nav><h2>On this page</h2>',
  '<ul><li><a href="#_top"><span>Overview</span></a></li><li><a href="#contents"><span>Contents</span></a></li></ul>',
  '</nav></starlight-toc>',
  '</body></html>',
].join('');

describe('withContentsSlots', () => {
  it('keeps the page’s top of each contents list Starlight drew, then a slot', () => {
    const shell = withContentsSlots(STARLIGHT_TOC);
    const marker = pageShellMarker('contents');
    const top = '<li><a href="#_top"><span>Overview</span></a></li>';

    expect(shell).toContain(
      `<div class="dropdown"><div class="kb-contents kb-contents-mobile"><ul class="isMobile">${top}</ul>${marker}</div></div>`,
    );
    expect(shell).toContain(
      `<h2>On this page</h2><div class="kb-contents"><ul>${top}</ul>${marker}</div></nav></starlight-toc>`,
    );
    expect(shell).not.toContain('#contents');
  });

  it('refuses a shell whose contents lists are not where Starlight draws them', () => {
    expect(() =>
      withContentsSlots(STARLIGHT_TOC.replace('<starlight-toc>', '<aside>')),
    ).toThrow(/Starlight's markup changed/u);
    expect(() =>
      withContentsSlots(STARLIGHT_TOC.replaceAll('#_top', '#start')),
    ).toThrow(/does not start at the page's top/u);
  });
});

describe('placeShellContents', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true });
    }
  });

  const SITE = 'https://docs.example.com';
  const SITEMAP =
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://docs.example.com/</loc></url><url><loc>https://docs.example.com/_shell/</loc></url><url><loc>https://docs.example.com/_shell/pdf/</loc></url></urlset>';

  const writeShells = async (kinds: readonly PageShellKind[]) => {
    for (const kind of kinds) {
      const folder = join(root ?? '', pageShellPath(kind));
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'index.html'), STARLIGHT_TOC);
    }
  };

  it('rewrites every shell a store build wrote and takes them out of the sitemaps, and does nothing without one', async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeFile(join(root, 'sitemap-0.xml'), SITEMAP);
    expect(await placeShellContents(root, SITE)).toBe(false);
    expect(await readFile(join(root, 'sitemap-0.xml'), 'utf8')).toBe(SITEMAP);

    await writeShells(PAGE_SHELL_KINDS);
    expect(await placeShellContents(root, SITE)).toBe(true);
    for (const kind of PAGE_SHELL_KINDS) {
      expect(
        await readFile(join(root, pageShellPath(kind), 'index.html'), 'utf8'),
      ).toBe(withContentsSlots(STARLIGHT_TOC));
    }
    const sitemap = await readFile(join(root, 'sitemap-0.xml'), 'utf8');
    expect(sitemap).toBe(withoutShells(SITEMAP, SITE));
    expect(sitemap).toContain('<loc>https://docs.example.com/</loc>');
    expect(sitemap).not.toContain('_shell');
  });

  it('refuses a build that wrote some shells and not others', async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeShells(['document', 'pdf']);
    await expect(placeShellContents(root, SITE)).rejects.toThrow(
      /wrote 2 of the 7 page shells/u,
    );
  });
});
