/**
 * The build's step on a store project's site shells (ADR-053): the home
 * page and the full index, drawn by their own components over the sample
 * corpus (lib/home-sample.ts).
 *
 * Each list the components drew is cut into templates of their own
 * markup, with tokens where the site Worker writes a reader's folders and
 * documents, and leaves a slot in its place (`ShellHome`, `ShellCorpus`).
 * Parsed here, at build time, so that the Worker never parses HTML.
 */
import * as cheerio from 'cheerio';

import { SAMPLE_TEXT } from './home-sample.js';
import {
  CORPUS_REPEATED_TOKENS,
  CORPUS_TEMPLATE_TOKENS,
  HOME_TEMPLATE_TOKENS,
  ICON_TEMPLATE_TOKENS,
  NAVIGATION_SAMPLE_HREF,
  navigationTemplate,
  navigationToken,
  siteShellMarker,
  type NavigationToken,
  type ShellCorpus,
  type ShellHome,
  type ShellIcons,
} from './page-shell.js';
import { STATUS_MARK_CLASS } from './status-mark.js';

type Api = cheerio.CheerioAPI;
type Selection = ReturnType<Api>;

/** `found`, which must be one element: the components' markup is as expected. */
function one(found: Selection, what: string): Selection {
  if (found.length !== 1) {
    throw new Error(
      `The site shell has ${found.length} ${what}, not one: the home page's markup changed.`,
    );
  }
  return found;
}

/** `found`'s elements, which must be `count`. */
function exactly(
  $: Api,
  found: Selection,
  count: number,
  what: string,
): Selection[] {
  if (found.length !== count) {
    throw new Error(
      `The site shell has ${found.length} ${what}, not ${count}: the home page's markup changed.`,
    );
  }
  return found.toArray().map((element) => $(element));
}

/** For a list `exactly` checked, which holds every element asked for. */
function missing(): never {
  throw new Error('The site shell lost an element it was checked to hold.');
}

/** The element's text nodes, which must be one, made `token`. */
function textToken(element: Selection, token: string, what: string): void {
  const texts = element
    .contents()
    .toArray()
    // A glyph already made a token is not the element's words.
    .filter(
      (node) =>
        node.type === 'text' &&
        node.data.trim() !== '' &&
        node.data !== navigationToken('icon'),
    );
  if (texts.length !== 1) {
    throw new Error(
      `The site shell's ${what} has ${texts.length} words, not one: the home page's markup changed.`,
    );
  }
  const [text] = texts;
  if (text !== undefined && text.type === 'text') {
    text.data = token;
  }
}

/** A date the sample was edited, made the `modified` and `date` tokens. */
function dateTokens(row: Selection): void {
  one(row.find('time'), 'dates')
    .attr('datetime', navigationToken('modified'))
    .text(navigationToken('date'));
}

/**
 * A list's glyphs, cut from a row of a Google Doc and one of a PDF, and the
 * row's glyph made the `icon` token.
 */
function iconsOf(
  $: Api,
  page: Selection,
  format: Selection,
  selector: string,
): ShellIcons {
  const pageIcon = one(page.find(selector), 'glyphs');
  const formatIcon = one(format.find(selector), 'glyphs');
  const formatClass = formatIcon.attr('class') ?? '';
  if (!formatClass.split(' ').includes('kb-format-pdf')) {
    throw new Error(
      "The site shell's sample glyph is not a PDF's: the home page's markup changed.",
    );
  }
  formatIcon.attr(
    'class',
    formatClass.replace(
      'kb-format-pdf',
      `kb-format-${navigationToken('format')}`,
    ),
  );
  const icons = { page: $.html(pageIcon), format: $.html(formatIcon) };
  pageIcon.replaceWith(navigationToken('icon'));
  formatIcon.replaceWith(navigationToken('icon'));
  return icons;
}

/** Every template, checked against the tokens it must hold. */
function checked<T extends object>(
  templates: T,
  tokens: Readonly<Record<string, readonly NavigationToken[]>>,
  repeated: Readonly<
    Record<string, readonly NavigationToken[] | undefined>
  > = {},
): T {
  for (const [name, expected] of Object.entries(tokens)) {
    const text = (templates as Record<string, unknown>)[name];
    if (typeof text === 'string') {
      navigationTemplate(name, text, expected, repeated[name]);
    }
  }
  return templates;
}

/**
 * The full index the components drew over the sample corpus, cut into its
 * templates, with `empty` the index of a reader who may read nothing.
 */
function cutCorpus($: Api, section: Selection, empty: Selection): ShellCorpus {
  const [described = missing(), previewed = missing()] = exactly(
    $,
    section.children('section.corpus-group'),
    2,
    'sample folders in the index',
  );
  const [formatRow = missing(), pageRow = missing()] = exactly(
    $,
    previewed.find('ul.corpus-list > li'),
    2,
    'sample rows in a folder',
  );
  const icons = iconsOf($, pageRow, formatRow, '.corpus-entry-icon');
  checked(icons, ICON_TEMPLATE_TOKENS);

  one(formatRow.find('a'), 'row links').attr('href', navigationToken('href'));
  textToken(
    one(formatRow.find('.corpus-entry-title'), 'row titles'),
    navigationToken('label'),
    'row title',
  );
  one(formatRow.find(`.${STATUS_MARK_CLASS}`), 'status marks').replaceWith(
    navigationToken('mark'),
  );
  for (const name of ['subfolder', 'type', 'status', 'owner'] as const) {
    if (formatRow.attr(`data-${name}`) === undefined) {
      throw new Error(
        `The site shell's sample row has no ${name} to filter by: the full index's markup changed.`,
      );
    }
    formatRow.attr(`data-${name}`, navigationToken(name));
  }
  const qualifier = one(
    formatRow.find('.corpus-entry-qualifier'),
    'qualifiers',
  );
  qualifier.text(navigationToken('text'));
  const qualifierHtml = $.html(qualifier);
  qualifier.replaceWith(navigationToken('qualifier'));
  dateTokens(formatRow);
  const entry = $.html(formatRow);

  const heading = one(described.find('.corpus-group-title'), 'folder headings');
  heading.attr('id', navigationToken('id')).text(navigationToken('label'));
  described.attr('aria-labelledby', navigationToken('id'));
  one(described.find('ul.corpus-list'), 'folder lists')
    .empty()
    .text(navigationToken('entries'));
  const group = $.html(described);

  described.remove();
  previewed.remove();
  section.append(navigationToken('entries'));
  const corpus: ShellCorpus = {
    section: $.html(section),
    group,
    entry,
    qualifier: qualifierHtml,
    icons,
    empty: $.html(one(empty.find('section.corpus'), 'empty indexes')),
  };
  return checked(corpus, CORPUS_TEMPLATE_TOKENS, CORPUS_REPEATED_TOKENS);
}

/** The sample of the index of a reader who may read nothing, taken out. */
function emptySample($: Api): Selection {
  const template = one(
    $('template[data-ctcdocs-sample="empty"]'),
    'empty index samples',
  );
  // A template's children are its content, which cheerio parses.
  const content = cheerio.load(template.html() ?? '');
  template.remove();
  return content.root();
}

/**
 * The home page's shell with each list made a slot, and the templates cut
 * from them (components/home).
 */
export function withHomeSlots(html: string): { html: string; home: ShellHome } {
  const $ = cheerio.load(html);

  const stat = one($('p.hero-stat'), 'counts');
  one(stat.children('strong'), 'counted numbers').text(
    navigationToken('count'),
  );
  stat
    .contents()
    .filter((_, node) => node.type === 'text')
    .remove();
  stat.append(navigationToken('text'));
  const statHtml = $.html(stat);
  stat.replaceWith(siteShellMarker('stat'));

  const onboarding = $('p.hero-onboarding');
  let start: string | undefined;
  if (onboarding.length > 0) {
    const link = one(onboarding, 'start links').children('a');
    if (one(link, 'start links').text() !== SAMPLE_TEXT.start) {
      throw new Error(
        "The site shell's start link is not the sample's: the home page's markup changed.",
      );
    }
    link.attr('href', navigationToken('href')).text(navigationToken('label'));
    start = $.html(onboarding);
    onboarding.replaceWith(siteShellMarker('start'));
  } else {
    one($('.hero-band'), 'hero bands').append(siteShellMarker('start'));
  }

  const categories = one($('section.categories'), 'folder cards');
  const [describedCard = missing(), previewedCard = missing()] = exactly(
    $,
    categories.find('ul.category-grid > li'),
    2,
    'sample cards',
  );
  const description = one(
    describedCard.find('.category-description'),
    'card descriptions',
  );
  description.text(navigationToken('text'));
  const descriptionHtml = $.html(description);

  const preview = one(previewedCard.find('ul.category-preview'), 'previews');
  const [formatItem = missing(), pageItem = missing()] = exactly(
    $,
    preview.children('li'),
    2,
    'sample preview items',
  );
  const previewIcons = checked(
    iconsOf($, pageItem, formatItem, '.category-preview-icon'),
    ICON_TEMPLATE_TOKENS,
  );
  one(pageItem.find('.category-preview-title'), 'preview titles').text(
    navigationToken('label'),
  );
  const previewItem = $.html(pageItem);
  preview.empty().text(navigationToken('entries'));
  const previewHtml = $.html(preview);

  one(previewedCard.find('a.category-card'), 'card links').attr(
    'href',
    navigationToken('href'),
  );
  one(previewedCard.find('.category-scale'), 'card counts').text(
    navigationToken('count'),
  );
  dateTokens(previewedCard);
  one(previewedCard.find('.category-name'), 'card names').text(
    navigationToken('label'),
  );
  one(previewedCard.find('.category-body'), 'card bodies')
    .empty()
    .text(navigationToken('body'));
  textToken(
    one(previewedCard.find('.category-foot'), 'card feet'),
    navigationToken('foot'),
    'card foot',
  );
  const card = $.html(previewedCard);
  describedCard.remove();
  previewedCard.remove();
  one(categories.find('ul.category-grid'), 'card grids').text(
    navigationToken('entries'),
  );
  const categoriesHtml = $.html(categories);
  categories.replaceWith(siteShellMarker('categories'));

  const recent = one($('section.recent'), 'recent lists');
  const items = recent.find('ul.recent-list > li');
  const [pageRecent = missing(), formatRecent = missing()] = exactly(
    $,
    items,
    3,
    'sample recent items',
  );
  const recentIcons = checked(
    iconsOf($, pageRecent, formatRecent, '.recent-icon'),
    ICON_TEMPLATE_TOKENS,
  );
  one(pageRecent.find('a'), 'recent links').attr(
    'href',
    navigationToken('href'),
  );
  textToken(
    one(pageRecent.find('.recent-title'), 'recent titles'),
    navigationToken('label'),
    'recent title',
  );
  one(pageRecent.find('.recent-folder'), 'recent folders').text(
    navigationToken('folder'),
  );
  dateTokens(pageRecent);
  const recentItem = $.html(pageRecent);
  one(recent.find('ul.recent-list'), 'recent lists')
    .empty()
    .text(navigationToken('entries'));
  const recentHtml = $.html(recent);
  recent.replaceWith(siteShellMarker('recent'));

  let index: ShellHome['index'];
  if ($('section.corpus').length > 0) {
    // The sample of an empty index is taken out first: it holds one too.
    const empty = emptySample($);
    const corpusSection = one($('section.corpus'), 'indexes');
    index = { corpus: cutCorpus($, corpusSection, empty) };
    corpusSection.replaceWith(siteShellMarker('index'));
  } else {
    const link = one($('p.full-index'), 'full index links');
    textToken(
      one(link.children('a'), 'full index links'),
      navigationToken('text'),
      'full index link',
    );
    index = { link: $.html(link) };
    link.replaceWith(siteShellMarker('index'));
  }

  const pattern = one($('p.agents-pattern'), 'Markdown examples');
  const code = one(pattern.children('code'), 'Markdown patterns');
  const example = one(pattern.children('a'), 'Markdown examples');
  if (example.attr('href') !== `${NAVIGATION_SAMPLE_HREF}index.md`) {
    throw new Error(
      "The site shell's Markdown example is not the sample's: the home page's markup changed.",
    );
  }
  example.attr('href', navigationToken('href')).text(navigationToken('label'));
  // What follows the pattern: the words before the example, and its link.
  const nodes = pattern.contents().toArray();
  const tail = nodes.slice(
    nodes.indexOf(code.get(0) as (typeof nodes)[number]) + 1,
  );
  const exampleHtml = tail.map((node) => $.html(node)).join('');
  $(tail).remove();
  code.after(siteShellMarker('example'));

  const home = checked(
    {
      stat: statHtml,
      ...(start === undefined ? {} : { start }),
      categories: categoriesHtml,
      card,
      description: descriptionHtml,
      preview: previewHtml,
      previewItem,
      previewIcons,
      recent: recentHtml,
      recentItem,
      recentIcons,
      index,
      example: exampleHtml,
    },
    HOME_TEMPLATE_TOKENS,
  );
  if ('link' in index) {
    navigationTemplate('link', index.link, HOME_TEMPLATE_TOKENS.link);
  }
  return { html: $.html(), home };
}

/**
 * The full index's shell with its index made the main slot, and the
 * templates cut from it. Its navigation is cut as a document's shell's is.
 */
export function withDocumentsSlots(html: string): {
  html: string;
  corpus: ShellCorpus;
} {
  const $ = cheerio.load(html);
  const empty = emptySample($);
  const section = one($('section.corpus'), 'indexes');
  const corpus = cutCorpus($, section, empty);
  section.replaceWith(siteShellMarker('main'));
  return { html: $.html(), corpus };
}
