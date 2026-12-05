import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  placeShellSlots,
  withContentsSlots,
  withListingSlots,
  withNavigationSlots,
  withoutShells,
} from './page-shell-build.js';
import {
  NAVIGATION_SAMPLE_HREF,
  PAGE_SHELL_KINDS,
  pageShellMarker,
  pageShellPath,
  pageShellValue,
  type PageShellKind,
  type ReportShellKind,
  siteShellMarker,
  siteShellPath,
} from './page-shell.js';
import { withDocumentsSlots, withHomeSlots } from './home-shell-build.js';
import {
  corpusMarkup,
  emptyMarkup,
  framed,
  homeMarkup,
} from './home-shell-test-support.js';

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

const CARET = '<svg class="caret c"><path d="m0"></path></svg>';
const LABEL = 'ctcdocs-nav:label';

/** A group of Starlight's sidebar, as it draws one. */
const group = (label: string, index: number, open: boolean, items: string) =>
  `<li class="c"><details${open ? ' open' : ''} class="c"><summary class="c"><span class="group-label c"><span class="large c">${label}</span></span>${CARET}</summary><sl-sidebar-restore data-index="${index}"></sl-sidebar-restore><ul class="c">${items}</ul></details></li>`;

/** The sidebar and the previous and next links the shell is built with. */
const STARLIGHT_NAVIGATION = [
  '<html><head></head><body>',
  '<sl-sidebar-state-persist data-hash="0abc123" class="p"><script>restore()</script><ul class="top-level c">',
  group(
    'Documentation',
    0,
    true,
    '<li class="c"><a href="/" class="c"><span class="c">Home</span></a></li><li class="c"><a href="/reference/" class="c" aria-label="Reference: Overview"><span class="c">Overview</span></a></li>',
  ),
  group(
    'Project',
    1,
    false,
    group(
      'Nested',
      2,
      false,
      '<li class="c"><a href="/about/" class="c"><span class="c">About</span></a></li>',
    ),
  ),
  group(
    LABEL,
    3,
    false,
    `<li class="c"><a href="${NAVIGATION_SAMPLE_HREF}" class="c"><span class="c">${LABEL}</span></a></li><li class="c"><a href="${NAVIGATION_SAMPLE_HREF}" class="c"><span class="c">${LABEL}</span><span class="sl-badge default small kb-format kb-format-ctcdocs-nav:format c b">ctcdocs-nav:text</span></a></li>`,
  ),
  '</ul></sl-sidebar-state-persist>',
  '<footer><div class="pagination-links print:hidden" dir="ltr">',
  `<a href="${NAVIGATION_SAMPLE_HREF}" rel="prev"><svg class="i"></svg><span>Previous<br><span class="link-title">${LABEL}</span></span></a>`,
  `<a href="${NAVIGATION_SAMPLE_HREF}" rel="next"><svg class="i"></svg><span>Next<br><span class="link-title">${LABEL}</span></span></a>`,
  '</div></footer>',
  '</body></html>',
].join('');

describe('withNavigationSlots', () => {
  it("cuts Starlight's markup of the sample tree and links into templates, and leaves slots", () => {
    const { html, navigation } = withNavigationSlots(STARLIGHT_NAVIGATION);

    expect(navigation).toEqual({
      group: `<li class="c"><details class="c"ctcdocs-nav:open><summary class="c"><span class="group-label c"><span class="large c">ctcdocs-nav:label</span></span>${CARET}</summary><sl-sidebar-restore data-index="ctcdocs-nav:index"></sl-sidebar-restore><ul class="c">ctcdocs-nav:entries</ul></details></li>`,
      link: '<li class="c"><a href="ctcdocs-nav:href" class="c"ctcdocs-nav:attributes><span class="c">ctcdocs-nav:label</span>ctcdocs-nav:badge</a></li>',
      badge:
        '<span class="sl-badge default small kb-format kb-format-ctcdocs-nav:format c b">ctcdocs-nav:text</span>',
      previous:
        '<a href="ctcdocs-nav:href" rel="prev"><svg class="i"></svg><span>Previous<br><span class="link-title">ctcdocs-nav:label</span></span></a>',
      next: '<a href="ctcdocs-nav:href" rel="next"><svg class="i"></svg><span>Next<br><span class="link-title">ctcdocs-nav:label</span></span></a>',
      firstGroup: 3,
      links: [
        { href: '/', title: 'Home' },
        { href: '/reference/', title: 'Reference: Overview' },
        { href: '/about/', title: 'About' },
      ],
    });
    expect(html).toContain(
      `<sl-sidebar-state-persist data-hash="${pageShellValue('navigation-hash')}" class="p">`,
    );
    expect(html).toContain(
      `<span class="c">About</span></a></li></ul></details></li></ul></details></li>${pageShellMarker('navigation')}</ul>`,
    );
    expect(html).toContain(
      `<div class="pagination-links print:hidden" dir="ltr">${pageShellMarker('previous')}${pageShellMarker('next')}</div>`,
    );
    expect(html).not.toContain('ctcdocs-nav');
    expect(html).not.toContain(NAVIGATION_SAMPLE_HREF);
  });

  it('refuses a shell whose sidebar or links are not as Starlight draws them', () => {
    const cut = (html: string) => () => withNavigationSlots(html);
    expect(
      cut(STARLIGHT_NAVIGATION.replace('<sl-sidebar-state-persist', '<nav')),
    ).toThrow(/0 sidebars/u);
    expect(
      cut(
        STARLIGHT_NAVIGATION.replace(
          `>${LABEL}</span></span>`,
          '>X</span></span>',
        ),
      ),
    ).toThrow(/does not end with the sample tree/u);
    expect(
      cut(
        STARLIGHT_NAVIGATION.replace(/<span class="sl-badge[^<]*<\/span>/u, ''),
      ),
    ).toThrow(/0 sample marks/u);
    expect(
      cut(
        STARLIGHT_NAVIGATION.replace(
          `href="${NAVIGATION_SAMPLE_HREF}" class`,
          'href="/x/" class',
        ),
      ),
    ).toThrow(/does not hold its two links/u);
    expect(
      cut(STARLIGHT_NAVIGATION.replace('rel="next"', 'rel="other"')),
    ).toThrow(/0 next links/u);
    expect(
      cut(
        STARLIGHT_NAVIGATION.replace(
          '<sl-sidebar-restore data-index="3"></sl-sidebar-restore>',
          '',
        ),
      ),
    ).toThrow(/0 sample restore points/u);
  });
});

const ICON = '<svg class="section-entry-icon c"><path d="M9 2"></path></svg>';
const SAMPLE = NAVIGATION_SAMPLE_HREF;

/** The sample rows a folder's shell lists, as SectionListing draws them. */
const SECTION_LISTING = [
  '<html><head></head><body><div class="sl-markdown-content"><ul class="section-list not-content c">',
  `<li class="section-entry c" data-kind="folder"><a class="section-entry-link c" href="${SAMPLE}"><span class="section-entry-title c">${ICON}${LABEL}<span class="section-entry-kind c"> (folder)</span></span><span class="section-entry-meta c">2 documents</span></a></li>`,
  `<li class="section-entry c" data-kind="document"><a class="section-entry-link c" href="${SAMPLE}"><span class="section-entry-title c">${ICON}${LABEL}<span class="section-entry-kind c"> (document)</span></span><relative-date class="section-entry-meta c"><time datetime="1970-01-01T00:00:00.000Z" class="c">Jan 1, 1970</time></relative-date></a><p class="section-entry-description c">ctcdocs-nav:text</p></li>`,
  `<li class="section-entry c" data-kind="document"><a class="section-entry-link c" href="${SAMPLE}"><span class="section-entry-title c"><span aria-hidden="true" class="section-entry-icon c kb-format kb-format-ctcdocs-nav:format"></span>${LABEL}<span class="section-entry-kind c"> (document)</span></span><relative-date class="section-entry-meta c"><time datetime="1970-01-01T00:00:00.000Z" class="c">Jan 1, 1970</time></relative-date></a></li>`,
  '</ul></div></body></html>',
].join('');

describe('withListingSlots', () => {
  it("cuts the folder shell's sample rows into templates, and leaves the main slot in their list", () => {
    const { html, listing } = withListingSlots(SECTION_LISTING);
    expect(listing).toEqual({
      folder: `<li class="section-entry c" data-kind="folder"><a class="section-entry-link c" href="ctcdocs-nav:href"><span class="section-entry-title c">${ICON}${LABEL}<span class="section-entry-kind c"> (folder)</span></span><span class="section-entry-meta c">ctcdocs-nav:count</span></a></li>`,
      document: `<li class="section-entry c" data-kind="document"><a class="section-entry-link c" href="ctcdocs-nav:href"><span class="section-entry-title c">ctcdocs-nav:icon${LABEL}<span class="section-entry-kind c"> (document)</span></span><relative-date class="section-entry-meta c"><time datetime="ctcdocs-nav:modified" class="c">ctcdocs-nav:date</time></relative-date></a>ctcdocs-nav:description</li>`,
      page: ICON,
      format:
        '<span aria-hidden="true" class="section-entry-icon c kb-format kb-format-ctcdocs-nav:format"></span>',
      description:
        '<p class="section-entry-description c">ctcdocs-nav:text</p>',
    });
    expect(html).toContain(
      `<ul class="section-list not-content c">${pageShellMarker('main')}</ul>`,
    );
    expect(html).not.toContain('ctcdocs-nav');
  });

  it('refuses a listing that is not as the platform draws it', () => {
    const cut = (html: string) => () => withListingSlots(html);
    expect(cut(SECTION_LISTING.replace('section-list', 'other'))).toThrow(
      /0 listings/u,
    );
    expect(
      cut(
        SECTION_LISTING.replace('data-kind="folder"', 'data-kind="document"'),
      ),
    ).toThrow(/three sample rows/u);
    expect(
      cut(
        SECTION_LISTING.replace(
          /<p class="section-entry-description[^]*?<\/p>/u,
          '',
        ),
      ),
    ).toThrow(/0 sample descriptions/u);
    expect(
      cut(SECTION_LISTING.replace('<time datetime', '<span datetime')),
    ).toThrow(/0 sample dates/u);
  });
});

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

describe('placeShellSlots', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true });
    }
  });

  const SITE = 'https://docs.example.com';
  const SITEMAP =
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://docs.example.com/</loc></url><url><loc>https://docs.example.com/_shell/</loc></url><url><loc>https://docs.example.com/_shell/pdf/</loc></url></urlset>';

  const SHELL = STARLIGHT_TOC.replace(
    '</body>',
    `${STARLIGHT_NAVIGATION.replace('<html><head></head><body>', '').replace('</body></html>', '')}</body>`,
  );

  /** A folder's shell lists the sample rows as well. */
  const FOLDER_SHELL = SHELL.replace(
    '</body>',
    `${SECTION_LISTING.replace('<html><head></head><body>', '').replace('</body></html>', '')}</body>`,
  );

  /** The home page, and the full index with the sidebar and no pagination. */
  const HOME_SHELL = framed(homeMarkup());
  const DOCUMENTS_SHELL = STARLIGHT_NAVIGATION.replace(
    /<footer>.*<\/footer>/su,
    `<main>${corpusMarkup(false)}${emptyMarkup(false)}</main>`,
  );

  /** A report page, its body's slot drawn by its route. */
  const REPORT_SHELL = STARLIGHT_NAVIGATION.replace(
    /<footer>.*<\/footer>/su,
    `<main>${siteShellMarker('main')}</main>`,
  );

  const writeShells = async (
    kinds: readonly PageShellKind[],
    sites = true,
    reports: readonly ReportShellKind[] = ['content-health'],
  ) => {
    for (const kind of kinds) {
      const folder = join(root ?? '', pageShellPath(kind));
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, 'index.html'),
        kind === 'folder' ? FOLDER_SHELL : SHELL,
      );
    }
    if (sites) {
      for (const [kind, html] of [
        ['home', HOME_SHELL],
        ['documents', DOCUMENTS_SHELL],
        ...reports.map((report) => [report, REPORT_SHELL] as const),
      ] as const) {
        const folder = join(root ?? '', siteShellPath(kind));
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, 'index.html'), html);
      }
    }
  };

  it('rewrites every shell a store build wrote and takes them out of the sitemaps, and does nothing without one', async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeFile(join(root, 'sitemap-0.xml'), SITEMAP);
    expect(await placeShellSlots(root, SITE)).toBeUndefined();
    expect(await readFile(join(root, 'sitemap-0.xml'), 'utf8')).toBe(SITEMAP);

    await writeShells(PAGE_SHELL_KINDS);
    const placed = withNavigationSlots(withContentsSlots(SHELL));
    const folder = withListingSlots(
      withNavigationSlots(withContentsSlots(FOLDER_SHELL)).html,
    );
    const home = withHomeSlots(HOME_SHELL);
    const documents = withDocumentsSlots(
      withNavigationSlots(DOCUMENTS_SHELL, { pagination: false }).html,
    );
    expect(await placeShellSlots(root, SITE)).toEqual({
      navigation: placed.navigation,
      listing: folder.listing,
      home: home.home,
      documents: documents.corpus,
    });
    expect(
      await readFile(join(root, siteShellPath('home'), 'index.html'), 'utf8'),
    ).toBe(home.html);
    expect(
      await readFile(
        join(root, siteShellPath('documents'), 'index.html'),
        'utf8',
      ),
    ).toBe(documents.html);
    for (const kind of PAGE_SHELL_KINDS) {
      expect(
        await readFile(join(root, pageShellPath(kind), 'index.html'), 'utf8'),
      ).toBe(kind === 'folder' ? folder.html : placed.html);
    }
    // A report page's shell has its navigation cut; the access review,
    // which a project without rules does not build, may be missing.
    expect(
      await readFile(
        join(root, siteShellPath('content-health'), 'index.html'),
        'utf8',
      ),
    ).toBe(withNavigationSlots(REPORT_SHELL, { pagination: false }).html);
    const sitemap = await readFile(join(root, 'sitemap-0.xml'), 'utf8');
    expect(sitemap).toBe(withoutShells(SITEMAP, SITE));
    expect(sitemap).toContain('<loc>https://docs.example.com/</loc>');
    expect(sitemap).not.toContain('_shell');
  });

  it('refuses a build that wrote some shells and not others', async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeShells(['document', 'pdf']);
    await expect(placeShellSlots(root, SITE)).rejects.toThrow(
      /wrote 5 of the 11 page shells/u,
    );
    await rm(root, { recursive: true, force: true });
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeShells(PAGE_SHELL_KINDS, false);
    await expect(placeShellSlots(root, SITE)).rejects.toThrow(
      /wrote 8 of the 11 page shells/u,
    );
  });

  it('cuts the access review when the build wrote it, and refuses a report shell without its slot', async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeShells(PAGE_SHELL_KINDS, true, [
      'content-health',
      'access-review',
    ]);
    await placeShellSlots(root, SITE);
    expect(
      await readFile(
        join(root, siteShellPath('access-review'), 'index.html'),
        'utf8',
      ),
    ).toBe(withNavigationSlots(REPORT_SHELL, { pagination: false }).html);

    await rm(root, { recursive: true, force: true });
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeShells(PAGE_SHELL_KINDS);
    await writeFile(
      join(root, siteShellPath('content-health'), 'index.html'),
      REPORT_SHELL.replace(siteShellMarker('main'), ''),
    );
    await expect(placeShellSlots(root, SITE)).rejects.toThrow(
      /content-health shell does not hold its body's slot once/u,
    );
  });

  it('refuses shells that draw the navigation differently', async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeShells(PAGE_SHELL_KINDS);
    await writeFile(
      join(root, pageShellPath('pdf'), 'index.html'),
      SHELL.replace('>Home<', '>Start<'),
    );
    await expect(placeShellSlots(root, SITE)).rejects.toThrow(
      /draw the navigation differently/u,
    );
  });

  it("refuses a full index whose sidebar is not the pages', and writes nothing", async () => {
    root = await mkdtemp(join(tmpdir(), 'ctcdocs-shell-'));
    await writeShells(PAGE_SHELL_KINDS);
    const documents = join(root, siteShellPath('documents'), 'index.html');
    await writeFile(documents, DOCUMENTS_SHELL.replace('>About<', '>Team<'));
    await expect(placeShellSlots(root, SITE)).rejects.toThrow(
      /draw the navigation differently/u,
    );
    expect(
      await readFile(join(root, pageShellPath('pdf'), 'index.html'), 'utf8'),
    ).toBe(SHELL);
  });
});
