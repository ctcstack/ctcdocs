/**
 * The site shells' bodies as the platform's components draw them over the
 * sample corpus (lib/home-sample.ts), for the tests of the build step that
 * cuts them (lib/home-shell-build.ts): the same elements and classes, each
 * component's scope class on its own elements.
 */
import { SAMPLE_TEXT } from './home-sample.js';
import { NAVIGATION_SAMPLE_HREF } from './page-shell.js';

const HREF = NAVIGATION_SAMPLE_HREF;
const date = (place: string, scope: string) =>
  `<relative-date class="${place} ${scope}"><time datetime="2026-01-01T00:00:00.000Z" class="${scope}">Jan 1, 2026</time></relative-date>`;
const pageIcon = (place: string, scope: string) =>
  `<svg aria-hidden="true" class="${place} ${scope}" viewBox="0 0 16 16"><path d="M9 2"></path></svg>`;
const pdfIcon = (place: string, scope: string) =>
  `<span aria-hidden="true" class="${place} ${scope} kb-format kb-format-pdf"></span>`;

/** The full index over the sample corpus; `heading` as the home page draws it. */
export function corpusMarkup(heading: boolean): string {
  const level = heading ? 'h3' : 'h2';
  const row = (icon: string, title: string, qualifier: string, mark = '') =>
    `<li data-owner="" data-status="" data-subfolder="" data-type="" class="c"><a href="${HREF}" class="c"><span class="corpus-entry-title c">${icon}${title}${mark}</span>${qualifier}${date('corpus-entry-date', 'c')}</a></li>`;
  const group = (label: string, rows: string) =>
    `<section aria-labelledby="${label}" class="corpus-group c"><${level} class="corpus-group-title c" id="${label}" data-pagefind-ignore>${label}</${level}><ul class="corpus-list c" data-pagefind-ignore>${rows}</ul></section>`;
  return [
    `<section class="corpus c"${heading ? ' aria-labelledby="home-index"' : ' aria-label="All documents"'}>`,
    heading
      ? '<h2 class="section-title c" id="home-index">All documents</h2>'
      : '',
    group(
      SAMPLE_TEXT.described,
      row(pageIcon('corpus-entry-icon', 'c'), SAMPLE_TEXT.page, ''),
    ),
    group(
      SAMPLE_TEXT.previewed,
      row(
        pdfIcon('corpus-entry-icon', 'c'),
        SAMPLE_TEXT.format,
        `<span class="corpus-entry-qualifier c">${SAMPLE_TEXT.qualifier}</span>`,
        `<span class="kb-status" data-mark="review">${SAMPLE_TEXT.status}</span>`,
      ) + row(pageIcon('corpus-entry-icon', 'c'), SAMPLE_TEXT.page, ''),
    ),
    '</section>',
  ].join('');
}

/** The index a reader who may read nothing sees, as the shells hold it. */
export function emptyMarkup(heading: boolean): string {
  return `<template data-ctcdocs-sample="empty"><section class="corpus c"${heading ? ' aria-labelledby="home-index"' : ' aria-label="All documents"'}>${heading ? '<h2 class="section-title c" id="home-index">All documents</h2>' : ''}<p class="corpus-empty c">No documents have been synchronized yet.</p></section><script type="module" src="/_astro/index.js"></script></template>`;
}

/** The home page's body over the sample corpus. */
export function homeMarkup({
  start = true,
  corpus = false,
}: { start?: boolean; corpus?: boolean } = {}): string {
  const card = (label: string, count: string, body: string, foot: string) =>
    `<li class="category-cell k"><a class="category-card k" href="${HREF}"><div class="category-head k"><span class="category-scale k">${count}</span>${date('category-age', 'k')}</div><h3 class="category-name k">${label}</h3><div class="category-body k">${body}</div><span class="category-foot k">${foot}<svg aria-hidden="true" class="category-arrow k"><path d="M3 8h10" class="k"></path></svg></span></a></li>`;
  const recent = (icon: string, title: string, folder: string) =>
    `<li class="r"><a href="${HREF}" class="r"><span class="recent-title r">${icon}${title}</span><span class="recent-folder r">${folder}</span>${date('recent-date', 'r')}</a></li>`;
  return [
    '<div class="home-page" data-pagefind-ignore><div class="hero h"><p class="hero-lede h">A lede.</p>',
    '<div class="hero-band h"><p class="hero-stat h"><strong class="h">3</strong> documents · latest source edit Jan 1, 2026</p>',
    start
      ? `<p class="hero-onboarding h">New here? Start with <a href="${HREF}" class="h">${SAMPLE_TEXT.start}</a>.</p>`
      : '',
    '</div></div>',
    '<section aria-labelledby="home-categories" class="categories k"><h2 class="section-title k" id="home-categories">Browse by folder</h2><ul class="category-grid k">',
    card(
      SAMPLE_TEXT.described,
      '1 document',
      `<p class="category-description k">${SAMPLE_TEXT.description}</p>`,
      'Open this folder',
    ),
    card(
      SAMPLE_TEXT.previewed,
      '2 documents',
      `<ul class="category-preview k"><li class="k">${pdfIcon('category-preview-icon', 'k')}<span class="category-preview-title k">${SAMPLE_TEXT.format}</span></li><li class="k">${pageIcon('category-preview-icon', 'k')}<span class="category-preview-title k">${SAMPLE_TEXT.page}</span></li></ul>`,
      'All 2 documents',
    ),
    '</ul></section>',
    '<section aria-labelledby="home-recent" class="recent r"><h2 class="section-title r" id="home-recent">Recently updated</h2><ul class="recent-list r">',
    recent(
      pageIcon('recent-icon', 'r'),
      SAMPLE_TEXT.page,
      SAMPLE_TEXT.described,
    ),
    recent(
      pdfIcon('recent-icon', 'r'),
      SAMPLE_TEXT.format,
      SAMPLE_TEXT.previewed,
    ),
    recent(
      pageIcon('recent-icon', 'r'),
      SAMPLE_TEXT.page,
      SAMPLE_TEXT.previewed,
    ),
    '</ul></section>',
    corpus
      ? corpusMarkup(true)
      : '<p class="full-index f"><a href="/documents/" class="f">Browse all 3 documents<svg aria-hidden="true" class="full-index-caret f"></svg></a></p>',
    '<section aria-labelledby="home-agents" class="agents a"><div class="agents-body a">',
    `<p class="agents-pattern a"><code class="a">/&lt;document&gt;/index.md</code> — for example <a href="${HREF}index.md" class="a">${HREF}index.md</a></p>`,
    '</div></section>',
    corpus ? emptyMarkup(true) : '',
    '</div>',
  ].join('');
}

/** A page with `body`, as Starlight frames it. */
export function framed(body: string): string {
  return `<html><head></head><body>${body}</body></html>`;
}
