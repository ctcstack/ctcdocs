/**
 * A store project's home page and full index (ADR-053, ADR-017): the
 * reader's corpus (`corpus.ts`) drawn into the templates the build cut from
 * the platform's own components (lib/home-shell-build.ts).
 *
 * Every count, date, card, row and example is the reader's: no title,
 * description or count of a document they may not read appears, a folder
 * appears only while it holds one they may, and the start page is linked
 * only for a reader who may read it. What a set of classes is shown is
 * drawn once and kept with its corpus. The templates are filled, never
 * parsed: labels and addresses are written escaped, as text. The words
 * around a count are the components' own. Web-standard only.
 */
import {
  CORPUS_REPEATED_TOKENS,
  CORPUS_TEMPLATE_TOKENS,
  editedDateLabel,
  HOME_TEMPLATE_TOKENS,
  ICON_TEMPLATE_TOKENS,
  navigationTemplate,
  type NavigationTemplate,
  type NavigationToken,
  type ShellCorpus,
  type ShellHome,
  type ShellIcons,
  type SiteShellMarker,
} from '../../lib/page-shell.js';
import type { CorpusRow, ReaderCorpus } from './corpus.js';
import { fill } from './navigation.js';
import { rowStatusMark } from '../../lib/status-mark.js';
import { escaped } from '../../lib/text.js';

/** How many documents a folder's card previews, as the component does. */
const PREVIEW_COUNT = 3;

type Templates<K extends string> = Readonly<Record<K, NavigationTemplate>>;

type IconTemplates = Templates<keyof ShellIcons>;

export interface CorpusTemplates {
  readonly section: NavigationTemplate;
  readonly group: NavigationTemplate;
  readonly entry: NavigationTemplate;
  readonly qualifier: NavigationTemplate;
  readonly empty: NavigationTemplate;
  readonly icons: IconTemplates;
}

export interface HomeTemplates {
  readonly stat: NavigationTemplate;
  readonly start?: NavigationTemplate;
  readonly categories: NavigationTemplate;
  readonly card: NavigationTemplate;
  readonly description: NavigationTemplate;
  readonly preview: NavigationTemplate;
  readonly previewItem: NavigationTemplate;
  readonly previewIcons: IconTemplates;
  readonly recent: NavigationTemplate;
  readonly recentItem: NavigationTemplate;
  readonly recentIcons: IconTemplates;
  readonly index:
    | { readonly corpus: CorpusTemplates }
    | { readonly link: NavigationTemplate };
  readonly example: NavigationTemplate;
}

function cut(
  name: string,
  text: string,
  tokens: readonly NavigationToken[],
  repeated: readonly NavigationToken[] = [],
): NavigationTemplate {
  return navigationTemplate(name, text, tokens, repeated);
}

function iconTemplates(icons: ShellIcons): IconTemplates {
  return {
    page: cut('page', icons.page, ICON_TEMPLATE_TOKENS.page),
    format: cut('format', icons.format, ICON_TEMPLATE_TOKENS.format),
  };
}

/**
 * The full index's templates, each cut at its tokens. A template that
 * holds a token it should not, or lacks one, means the build and this
 * Worker are not of one release.
 */
export function corpusTemplates(corpus: ShellCorpus): CorpusTemplates {
  return {
    section: cut('section', corpus.section, CORPUS_TEMPLATE_TOKENS.section),
    group: cut(
      'group',
      corpus.group,
      CORPUS_TEMPLATE_TOKENS.group,
      CORPUS_REPEATED_TOKENS.group,
    ),
    entry: cut('entry', corpus.entry, CORPUS_TEMPLATE_TOKENS.entry),
    qualifier: cut(
      'qualifier',
      corpus.qualifier,
      CORPUS_TEMPLATE_TOKENS.qualifier,
    ),
    empty: cut('empty', corpus.empty, CORPUS_TEMPLATE_TOKENS.empty),
    icons: iconTemplates(corpus.icons),
  };
}

/** The home page's templates, each cut at its tokens. */
export function homeTemplates(home: ShellHome): HomeTemplates {
  const tokens = HOME_TEMPLATE_TOKENS;
  return {
    stat: cut('stat', home.stat, tokens.stat),
    ...(home.start === undefined
      ? {}
      : { start: cut('start', home.start, tokens.start) }),
    categories: cut('categories', home.categories, tokens.categories),
    card: cut('card', home.card, tokens.card),
    description: cut('description', home.description, tokens.description),
    preview: cut('preview', home.preview, tokens.preview),
    previewItem: cut('previewItem', home.previewItem, tokens.previewItem),
    previewIcons: iconTemplates(home.previewIcons),
    recent: cut('recent', home.recent, tokens.recent),
    recentItem: cut('recentItem', home.recentItem, tokens.recentItem),
    recentIcons: iconTemplates(home.recentIcons),
    index:
      'corpus' in home.index
        ? { corpus: corpusTemplates(home.index.corpus) }
        : { link: cut('link', home.index.link, tokens.link) },
    example: cut('example', home.example, tokens.example),
  };
}

/** A row's glyph, in the list whose glyphs `icons` are. */
function icon(icons: IconTemplates, row: CorpusRow): string {
  return row.format === 'google-doc'
    ? fill(icons.page, {})
    : fill(icons.format, { format: escaped(row.format) });
}

/** When a row was edited, as a list's `time` says it. */
function edited(row: CorpusRow) {
  return {
    modified: escaped(row.modified),
    date: escaped(editedDateLabel(row.modified)),
  };
}

const documentsLabel = (count: number) =>
  count === 1 ? 'document' : 'documents';

/** The full index of a reader's corpus. */
export function drawCorpus(
  templates: CorpusTemplates,
  corpus: ReaderCorpus,
): string {
  if (corpus.groups.length === 0) {
    return fill(templates.empty, {});
  }
  let groups = '';
  for (const group of corpus.groups) {
    let entries = '';
    for (const row of group.rows) {
      entries += fill(templates.entry, {
        subfolder: escaped(row.subfolder ?? ''),
        type: escaped(row.labels?.type ?? ''),
        status: escaped(row.labels?.status ?? ''),
        owner: escaped(row.labels?.owner ?? ''),
        href: escaped(row.href),
        icon: icon(templates.icons, row),
        label: escaped(row.title),
        mark: rowStatusMark(row.labels),
        qualifier:
          row.qualifier === undefined
            ? ''
            : fill(templates.qualifier, { text: escaped(row.qualifier) }),
        ...edited(row),
      });
    }
    groups += fill(templates.group, {
      id: escaped(group.facts.id),
      label: escaped(group.facts.label),
      entries,
    });
  }
  return fill(templates.section, { entries: groups });
}

/** What the home page draws that its corpus does not hold. */
export interface HomeSettings {
  /** How many documents it lists as edited last. */
  readonly recentLimit: number;
  /** The address of the page a newcomer starts with, if the project names one. */
  readonly start?: string;
}

const drawnHomes = new WeakMap<
  ReaderCorpus,
  Readonly<Record<SiteShellMarker, string>>
>();
const drawnIndexes = new WeakMap<ReaderCorpus, string>();

/**
 * The home page's lists for a reader's corpus, drawn once for as long as
 * that corpus is kept: the templates and settings come with the map.
 */
export function homeFor(
  templates: HomeTemplates,
  corpus: ReaderCorpus,
  settings: HomeSettings,
): Readonly<Record<SiteShellMarker, string>> {
  let drawn = drawnHomes.get(corpus);
  if (drawn === undefined) {
    drawn = drawHome(templates, corpus, settings);
    drawnHomes.set(corpus, drawn);
  }
  return drawn;
}

/** The full index of a reader's corpus, drawn once, as `homeFor` is. */
export function corpusFor(
  templates: CorpusTemplates,
  corpus: ReaderCorpus,
): string {
  let drawn = drawnIndexes.get(corpus);
  if (drawn === undefined) {
    drawn = drawCorpus(templates, corpus);
    drawnIndexes.set(corpus, drawn);
  }
  return drawn;
}

/** The home page's lists for a reader's corpus, by the slot each fills. */
export function drawHome(
  templates: HomeTemplates,
  corpus: ReaderCorpus,
  settings: HomeSettings,
): Readonly<Record<SiteShellMarker, string>> {
  const { rows, groups } = corpus;
  const [latest] = rows;

  const stat = fill(templates.stat, {
    count: escaped(String(rows.length)),
    text: escaped(
      ` ${documentsLabel(rows.length)}${
        latest === undefined
          ? ''
          : ` · latest source edit ${editedDateLabel(latest.modified)}`
      }`,
    ),
  });

  const startRow =
    settings.start === undefined
      ? undefined
      : rows.find((row) => row.href === `/${settings.start}/`);
  const start =
    templates.start === undefined || startRow === undefined
      ? ''
      : fill(templates.start, {
          href: escaped(startRow.href),
          label: escaped(startRow.title),
        });

  let cards = '';
  for (const group of groups) {
    const [newest] = group.rows;
    const count = group.rows.length;
    cards += fill(templates.card, {
      href: escaped(group.href),
      count: escaped(`${count} ${documentsLabel(count)}`),
      ...(newest === undefined ? {} : edited(newest)),
      label: escaped(group.facts.label),
      body:
        group.description === undefined
          ? fill(templates.preview, {
              entries: group.rows
                .slice(0, PREVIEW_COUNT)
                .map((row) =>
                  fill(templates.previewItem, {
                    icon: icon(templates.previewIcons, row),
                    label: escaped(row.title),
                  }),
                )
                .join(''),
            })
          : fill(templates.description, {
              text: escaped(group.description),
            }),
      foot: escaped(
        count === 1 ? 'Open this folder' : `All ${count} documents`,
      ),
    });
  }

  const recentRows = rows.slice(0, settings.recentLimit);
  const recent =
    recentRows.length === 0
      ? ''
      : fill(templates.recent, {
          entries: recentRows
            .map((row) =>
              fill(templates.recentItem, {
                href: escaped(row.href),
                icon: icon(templates.recentIcons, row),
                label: escaped(row.title),
                folder: escaped(row.folder),
                ...edited(row),
              }),
            )
            .join(''),
        });

  const index =
    'corpus' in templates.index
      ? drawCorpus(templates.index.corpus, corpus)
      : fill(templates.index.link, {
          text: escaped(
            `Browse all ${rows.length} ${documentsLabel(rows.length)}`,
          ),
        });

  const example =
    latest === undefined
      ? ''
      : fill(templates.example, {
          href: escaped(`${latest.href}index.md`),
          label: escaped(`${latest.href}index.md`),
        });

  return {
    stat,
    start,
    categories:
      cards === '' ? '' : fill(templates.categories, { entries: cards }),
    recent,
    index,
    example,
    main: '',
    navigation: '',
  };
}
