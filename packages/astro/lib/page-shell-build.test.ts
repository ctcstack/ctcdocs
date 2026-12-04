import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { placeShellContents, withContentsSlots } from './page-shell-build.js';
import { pageShellMarker } from './page-shell.js';

/** The two contents lists Starlight draws, as it nests them. */
const STARLIGHT_TOC = [
  '<html><head></head><body>',
  '<mobile-starlight-toc><nav><details><summary>On this page</summary>',
  '<div class="dropdown"><ul class="isMobile"><li><a href="#_top"><span>Overview</span></a></li></ul></div>',
  '</details></nav></mobile-starlight-toc>',
  '<starlight-toc><nav><h2>On this page</h2>',
  '<ul><li><a href="#_top"><span>Overview</span></a></li></ul>',
  '</nav></starlight-toc>',
  '</body></html>',
].join('');

describe('withContentsSlots', () => {
  it('makes each contents list Starlight drew a slot, and keeps its frame', () => {
    const shell = withContentsSlots(STARLIGHT_TOC);
    const marker = pageShellMarker('contents');

    expect(shell).toContain(
      `<div class="dropdown"><div class="kb-contents kb-contents-mobile">${marker}</div></div>`,
    );
    expect(shell).toContain(
      `<h2>On this page</h2><div class="kb-contents">${marker}</div></nav></starlight-toc>`,
    );
    expect(shell).not.toContain('Overview');
  });

  it('refuses a shell whose contents lists are not where Starlight draws them', () => {
    expect(() =>
      withContentsSlots(STARLIGHT_TOC.replace('<starlight-toc>', '<aside>')),
    ).toThrow(/Starlight's markup changed/u);
  });
});

describe('placeShellContents', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rewrites the shell a store build wrote, and does nothing without one', async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    expect(await placeShellContents(root)).toBe(false);

    await mkdir(join(root, '_shell'));
    await writeFile(join(root, '_shell', 'index.html'), STARLIGHT_TOC);
    expect(await placeShellContents(root)).toBe(true);
    expect(await readFile(join(root, '_shell', 'index.html'), 'utf8')).toBe(
      withContentsSlots(STARLIGHT_TOC),
    );
  });
});
