import { describe, expect, it } from 'vitest';

import { withDocumentsSlots, withHomeSlots } from './home-shell-build.js';
import {
  corpusMarkup,
  emptyMarkup,
  framed,
  homeMarkup,
} from './home-shell-test-support.js';
import { siteShellMarker } from './page-shell.js';

const T = (name: string) => `ctcdocs-nav:${name}`;

describe('withHomeSlots', () => {
  it("cuts the home page's lists into templates and leaves a slot for each", () => {
    const { html, home } = withHomeSlots(framed(homeMarkup()));
    expect(home.stat).toBe(
      `<p class="hero-stat h"><strong class="h">${T('count')}</strong>${T('text')}</p>`,
    );
    expect(home.start).toBe(
      `<p class="hero-onboarding h">New here? Start with <a href="${T('href')}" class="h">${T('label')}</a>.</p>`,
    );
    expect(home.categories).toContain(
      `<ul class="category-grid k">${T('entries')}</ul>`,
    );
    expect(home.card).toContain(`href="${T('href')}"`);
    expect(home.card).toContain(
      `<span class="category-scale k">${T('count')}</span>`,
    );
    expect(home.card).toContain(
      `<time datetime="${T('modified')}" class="k">${T('date')}</time>`,
    );
    expect(home.card).toContain(
      `<div class="category-body k">${T('body')}</div>`,
    );
    expect(home.card).toContain(
      `<span class="category-foot k">${T('foot')}<svg`,
    );
    expect(home.description).toBe(
      `<p class="category-description k">${T('text')}</p>`,
    );
    expect(home.preview).toBe(
      `<ul class="category-preview k">${T('entries')}</ul>`,
    );
    expect(home.previewItem).toBe(
      `<li class="k">${T('icon')}<span class="category-preview-title k">${T('label')}</span></li>`,
    );
    expect(home.previewIcons.format).toBe(
      `<span aria-hidden="true" class="category-preview-icon k kb-format kb-format-${T('format')}"></span>`,
    );
    expect(home.recentItem).toContain(
      `<span class="recent-title r">${T('icon')}${T('label')}</span><span class="recent-folder r">${T('folder')}</span>`,
    );
    expect(home.recentIcons.page).toContain('class="recent-icon r"');
    expect(home.index).toEqual({
      link: `<p class="full-index f"><a href="/documents/" class="f">${T('text')}<svg aria-hidden="true" class="full-index-caret f"></svg></a></p>`,
    });
    expect(home.example).toBe(
      ` — for example <a href="${T('href')}" class="a">${T('label')}</a>`,
    );

    for (const slot of [
      'stat',
      'start',
      'categories',
      'recent',
      'index',
      'example',
    ] as const) {
      expect(html.split(siteShellMarker(slot))).toHaveLength(2);
    }
    expect(html).toContain(
      `<code class="a">/&lt;document&gt;/index.md</code>${siteShellMarker('example')}</p>`,
    );
    expect(html).not.toContain('ctcdocs-sample');
    expect(html).not.toContain('ctcdocs-nav');
  });

  it('cuts the full index when the home page carries it, and leaves the start slot where a project names no start page', () => {
    const { html, home } = withHomeSlots(
      framed(homeMarkup({ start: false, corpus: true })),
    );
    expect(home.start).toBeUndefined();
    expect(html).toContain(`${siteShellMarker('start')}</div>`);
    expect('corpus' in home.index && home.index.corpus.group).toContain(
      `<h3 class="corpus-group-title c" id="${T('id')}"`,
    );
    expect(html).not.toContain('data-ctcdocs-sample');
  });

  it('refuses a home page that does not draw the sample as expected', () => {
    expect(() =>
      withHomeSlots(
        framed(
          homeMarkup().replace(
            '<ul class="category-grid k">',
            '<ul class="category-grid k"><li></li>',
          ),
        ),
      ),
    ).toThrow(/sample cards, not 2/u);
    expect(() =>
      withHomeSlots(
        framed(homeMarkup().replace('index.md" class="a"', '" class="a"')),
      ),
    ).toThrow(/Markdown example is not the sample's/u);
    expect(() =>
      withHomeSlots(
        framed(homeMarkup().replace('kb-format-pdf', 'kb-format-sheet')),
      ),
    ).toThrow(/sample glyph is not a PDF's/u);
  });
});

describe('withDocumentsSlots', () => {
  it('cuts the full index into templates and leaves the main slot', () => {
    const { html, corpus } = withDocumentsSlots(
      framed(`<main>${corpusMarkup(false)}${emptyMarkup(false)}</main>`),
    );
    expect(corpus.section).toBe(
      `<section class="corpus c" aria-label="All documents">${T('entries')}</section>`,
    );
    expect(corpus.group).toBe(
      `<section aria-labelledby="${T('id')}" class="corpus-group c"><h2 class="corpus-group-title c" id="${T('id')}" data-pagefind-ignore="">${T('label')}</h2><ul class="corpus-list c" data-pagefind-ignore="">${T('entries')}</ul></section>`,
    );
    expect(corpus.entry).toBe(
      `<li data-owner="${T('owner')}" data-status="${T('status')}" data-subfolder="${T('subfolder')}" data-type="${T('type')}" class="c"><a href="${T('href')}" class="c"><span class="corpus-entry-title c">${T('icon')}${T('label')}${T('mark')}</span>${T('qualifier')}<relative-date class="corpus-entry-date c"><time datetime="${T('modified')}" class="c">${T('date')}</time></relative-date></a></li>`,
    );
    expect(corpus.qualifier).toBe(
      `<span class="corpus-entry-qualifier c">${T('text')}</span>`,
    );
    expect(corpus.empty).toBe(
      '<section class="corpus c" aria-label="All documents"><p class="corpus-empty c">No documents have been synchronized yet.</p></section>',
    );
    expect(html).toBe(framed(`<main>${siteShellMarker('main')}</main>`));
  });

  it('refuses rows with nothing to filter them by', () => {
    expect(() =>
      withDocumentsSlots(
        framed(
          `<main>${corpusMarkup(false).replaceAll(' data-owner=""', '')}${emptyMarkup(false)}</main>`,
        ),
      ),
    ).toThrow(/no owner to filter by/u);
  });

  it('refuses a full index without its sample of an empty one', () => {
    expect(() =>
      withDocumentsSlots(framed(`<main>${corpusMarkup(false)}</main>`)),
    ).toThrow(/0 empty index samples, not one/u);
  });
});
