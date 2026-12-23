/**
 * The content health page's body (ADR-024, ADR-025, ADR-037): what editors
 * have to fix, most urgent first, and what is already in order.
 *
 * It leads with the state of the whole knowledge base: one figure, and one
 * bar of every file by its most urgent task. Below, every group of findings
 * sits under its priority: fix now, fix next, improve, tidy up. A group is
 * folded to one line saying what it
 * is, what to do, how many files and where; open, it gives the instruction
 * and every file, each with one action: open it in Google Docs or Drive.
 * The checks that found nothing are listed under their priority, so what is
 * in order shows as plainly as what is not. What waits in the project's
 * drafts folder comes last (ADR-061).
 *
 * A pure function of the reports, so a Git project's build and a store
 * project's publisher draw the same page (ADR-053): the build places it in
 * the route, which carries the page's script and styles; the publisher
 * writes it to the bucket for the site Worker to place in the route's
 * shell. Every text is set as text, never as markup.
 */
import {
  type AccessFinding,
  folderTrailText,
  PLATFORM_ROUTE_HREFS,
  ROOT_FOLDER_LABEL,
} from '@ctcstack/ctcdocs-core';
import type { Element } from 'hast';
import { toHtml } from 'hast-util-to-html';

import {
  type Drafts,
  googleDocsUrl,
  type HealthReport,
  sectionOf,
  type SyncState,
  type UnpublishedItem,
} from './content-health-data.js';
import {
  buildHealthView,
  describeStrayLetters,
  type HealthEntry,
  type HealthFile,
  type HealthGroup,
  markStrayLetters,
  type Priority,
  PRIORITIES,
  strayLetters,
} from './content-health-view.js';
import { type Child, e } from './html-tree.js';
import { starlightIcon as icon } from './starlight-icons.js';

export interface ContentHealthInput {
  /** The title report, or none before a sync has written one. */
  readonly report: HealthReport | undefined;
  /** The sync report, or none before a sync has written one. */
  readonly state: SyncState | undefined;
  /** Whether the section on what people could not find is drawn (ADR-051). */
  readonly insights: boolean;
  /** Folders closed for want of a rule, and rules that drifted (ADR-039). */
  readonly accessFindings: readonly AccessFinding[];
  /** The Drive folder the site reads; documents directly in it have no folder. */
  readonly rootFolderId: string | null;
}

/** A group this long starts folded, even under "Fix now". */
const OPEN_UP_TO = 20;

/**
 * The owner filter's value for a document whose header names no one. It is
 * no one's name: the sync takes a header that says it for one without.
 */
const NO_OWNER = 'none';

const ICONS = {
  'fix-now': 'error',
  'fix-next': 'warning',
  improve: 'information',
  'tidy-up': 'pencil',
  good: 'approve-check-circle',
} as const satisfies Record<Priority | 'good', string>;

/**
 * A file's state by its most urgent task. These name files, not priorities,
 * so the overview's counts never sit under a priority's own label.
 */
const FILE_STATES: Record<Priority | 'good', string> = {
  'fix-now': 'Need a fix now',
  'fix-next': 'Need a fix next',
  improve: 'Only improvements',
  'tidy-up': 'Only tidying',
  good: 'All good',
};

const HEADLINES: Record<Priority, string> = {
  'fix-now': 'to fix now',
  'fix-next': 'to fix next',
  improve: 'to improve',
  'tidy-up': 'to tidy up',
};

const plural = (count: number, one: string, many = `${one}s`) =>
  `${String(count)} ${count === 1 ? one : many}`;

/**
 * A folder access finding as one line: what it is, and what to do (ADR-039).
 * The fix is always a change to the site configuration, which editors ask
 * the site's maintainers for.
 */
function describeAccess(
  finding: AccessFinding,
  rootFolderId: string | null,
): { name: string; where: string; what: string } {
  const where = (trail: readonly string[]) =>
    trail.length > 0 ? trail.join(' › ') : 'Top of the Drive';
  switch (finding.code) {
    case 'folder-without-rule':
      return {
        name:
          finding.folder === rootFolderId
            ? 'Documents outside any folder'
            : finding.name,
        where: where(finding.trail),
        what: `No rule: ${plural(finding.documents, 'document')} closed to everyone but the admins until a rule names this folder`,
      };
    case 'rule-group-not-admitted-above':
      return {
        name: finding.name,
        where: where(finding.trail),
        what: `${finding.groups.join(', ')} ${finding.groups.length === 1 ? 'is' : 'are'} not named by a rule above, so ${finding.groups.length === 1 ? 'it admits' : 'they admit'} no one here`,
      };
    case 'rule-folder-missing':
      return {
        name: finding.label,
        where: 'Not in the Drive',
        what: 'A rule names a folder the site does not have: update or remove it',
      };
    case 'rule-label-outdated':
      return {
        name: finding.name,
        where: where(finding.trail),
        what: `The rule still calls it "${finding.label}"`,
      };
  }
}

const unpublishedStatus = (item: UnpublishedItem) =>
  item.status === 'incomplete'
    ? 'On the site, incomplete.'
    : item.status === 'out-of-date' && item.publishedVersion
      ? `The site shows the version edited on ${item.publishedVersion.slice(0, 10)}.`
      : undefined;

const trail = (item: { folderPath: readonly string[] }) =>
  folderTrailText(item.folderPath);

/** What a file's line shows, whatever found it. */
interface FileRow {
  readonly name: string;
  readonly slug?: string | undefined;
  readonly source: string;
  readonly sourceLabel: string;
  readonly meta: readonly string[];
  readonly details: readonly string[];
}

/** What every kind of entry shows, read once so the markup is one shape. */
function entryRow(group: HealthGroup, entry: HealthEntry): FileRow {
  switch (entry.kind) {
    case 'issue':
      return {
        name: entry.document.title,
        slug: entry.document.slug,
        source: googleDocsUrl(
          entry.document.id,
          entry.issues.find((issue) => issue.headingId),
        ),
        sourceLabel: 'Open in Google Docs',
        meta: [trail(entry.document)],
        details: group.code.startsWith('file-name-')
          ? [`Drive name: “${entry.document.name}”`]
          : [],
      };
    case 'unpublished': {
      const letters = entry.item.detail
        ? strayLetters(entry.item.detail)
        : undefined;
      const detail = [
        unpublishedStatus(entry.item),
        letters ? describeStrayLetters(letters) : entry.item.detail,
      ]
        .filter(Boolean)
        .join(' ');
      return {
        name: entry.item.name,
        slug: entry.item.slug,
        source: entry.item.sourceUrl,
        sourceLabel: 'Open in Google Drive',
        meta: [trail(entry.item), entry.item.type],
        details: detail ? [detail] : [],
      };
    }
    case 'note':
      return {
        name: entry.note.name,
        slug: entry.note.slug,
        source: entry.note.sourceUrl,
        sourceLabel: 'Open in Google Drive',
        meta: [trail(entry.note), entry.note.type],
        details: entry.note.detail ? [entry.note.detail] : [],
      };
  }
}

/** The headings an issue quotes, each in quotes, its stray letters marked. */
function issueLines(entry: HealthEntry): Element[] {
  if (entry.kind !== 'issue') {
    return [];
  }
  return entry.issues
    .filter((issue) => issue.text)
    .map((issue) => {
      const letters = issue.detail ? strayLetters(issue.detail) : undefined;
      const quoted = letters
        ? markStrayLetters(issue.text ?? '', letters.letters)
        : [{ text: issue.text ?? '', stray: false }];
      const line: Child[] = [
        '“',
        quoted.map((run) => (run.stray ? e('mark', run.text) : run.text)),
        '”',
      ];
      return e('p.health-detail', [
        'Heading: ',
        issue.headingId
          ? e(
              'a',
              {
                href: googleDocsUrl(entry.document.id, issue),
                rel: ['noopener', 'noreferrer'],
                target: '_blank',
              },
              line,
            )
          : e('span', line),
        letters
          ? ` — ${describeStrayLetters(letters)}`
          : issue.detail
            ? ` — ${issue.detail}`
            : null,
        issue.related
          ? [
              ' — the title of ',
              e('a', { href: `/${issue.related.slug}/` }, issue.related.title),
            ]
          : null,
      ]);
    });
}

/** What the page's filter matches a file by. */
const filterData = (file: HealthFile) => ({
  dataSection: file.section,
  dataOwner: file.owner === null ? NO_OWNER : (file.owner ?? ''),
});

/** A file's name, its links, where it is and who answers for it. */
function fileLines(row: FileRow, owner: string | null | undefined): Child[] {
  return [
    e('div.health-item-head', [
      e('span.health-item-name', row.name),
      e('span.health-item-actions', [
        row.slug
          ? e('a.health-item-page', { href: `/${row.slug}/` }, 'View page')
          : null,
        e(
          'a.health-source',
          {
            href: row.source,
            rel: ['noopener', 'noreferrer'],
            target: '_blank',
          },
          [row.sourceLabel, icon('external', '0.875rem')],
        ),
      ]),
    ]),
    e(
      'p.health-meta',
      [
        ...row.meta,
        ...(owner === undefined
          ? []
          : [owner === null ? 'No owner' : `Owner: ${owner}`]),
      ].join(' · '),
    ),
    row.details.map((detail) => e('p.health-detail', detail)),
  ];
}

/**
 * One group: what it is, what to do, how many files and where, and,
 * unfolded, the instruction and each file. The folded summary is the
 * group's row in the overview of work, so a reader can scan a priority
 * without opening anything. Each file leads with one action, opening its
 * source in Google Docs or Drive, at the paragraph concerned when a check
 * names one; its page on the site is a quieter link.
 */
function healthGroup(group: HealthGroup, open: boolean): Element {
  const unit = group.entries.some((entry) => entry.others)
    ? 'group'
    : group.source === 'check'
      ? 'document'
      : 'file';
  return e(
    'details.health-group',
    {
      id: group.id,
      open,
      dataGroup: true,
      dataPriority: group.priority,
      dataDefaultOpen: open ? '' : undefined,
    },
    [
      e('summary', [
        e('span.health-group-caret', { ariaHidden: 'true' }),
        e('span.health-group-head', [
          e('span.health-group-title', group.title),
          group.action
            ? e('span.health-group-action', [
                icon('right-arrow', '0.875rem'),
                group.action,
              ])
            : null,
        ]),
        e('span.health-group-count', { dataUnit: unit }, [
          e('span', { dataCount: true }, String(group.entries.length)),
          ' ',
          e(
            'span',
            { dataCountUnit: true },
            group.entries.length === 1 ? unit : `${unit}s`,
          ),
        ]),
        e('span.health-group-where', { dataWhere: true }, group.where),
      ]),
      e('div.health-group-body', [
        e('p.health-instruction', [
          e('strong', 'How to fix:'),
          ' ',
          group.instruction,
        ]),
        e(
          'ul',
          group.entries.map((entry) =>
            e(
              'li',
              { dataKind: entry.kind, dataFile: true, ...filterData(entry) },
              [
                fileLines(entryRow(group, entry), entry.owner),
                issueLines(entry),
                entry.others?.map((other) =>
                  e(
                    'div.health-other',
                    { dataFile: true, ...filterData(other) },
                    fileLines(
                      {
                        name: other.document.name,
                        slug: other.document.slug,
                        source: other.document.sourceUrl,
                        sourceLabel: 'Open in Google Drive',
                        meta: [trail(other.document)],
                        details: other.document.detail
                          ? [other.document.detail]
                          : [],
                      },
                      other.owner,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ]),
    ],
  );
}

/**
 * What people could not find (ADR-051): an empty, hidden frame the page's
 * script fills from the Worker's admins-only route. Anyone else, the
 * Worker refuses, and the section stays hidden.
 */
function insightsReport(): Element {
  return e('insights-report', [
    e(
      'section.health-tier#not-found',
      { ariaLabelledBy: 'not-found-title', hidden: true, dataInsights: true },
      [
        e('h2#not-found-title', [e('span', 'What people could not find')]),
        e('p.health-lede', { dataLede: true }),
        e('p.health-notice', { dataPartial: true, hidden: true }),
        e('ul.health-folders', { dataGroups: true }),
        e('div', { dataUnread: true, hidden: true }, [
          e('h3.health-block-heading', 'Found, but not opened'),
          e(
            'p.health-lede',
            'Documents searches returned often and assistants seldom read: their title or first lines may not say what they hold.',
          ),
          e('ul.health-folders', { dataUnreadList: true }),
        ]),
      ],
    ),
  ]);
}

/**
 * What waits in the project's drafts folder, the longest first (ADR-061).
 * The page's script adds how long ago each file was created.
 */
function draftsList(drafts: Drafts): Element {
  const { label, found, files } = drafts;
  return e('section.health-tier#drafts', { dataTier: true, dataWhole: true }, [
    e('h2', [
      e('span', label),
      found ? e('span.health-tier-count', plural(files.length, 'file')) : null,
    ]),
    e(
      'p.health-lede',
      !found
        ? 'Drive no longer lists the folder this site is told to look for drafts in. Ask whoever maintains the site to name it again.'
        : files.length === 0
          ? 'Nothing waits in this folder.'
          : 'Files in this folder are not on the site. Finish each one and move it to the folder it belongs in, or archive it. The ones created first are on top.',
    ),
    files.length > 0
      ? e(
          'ul.health-folders',
          files.map((file) =>
            e('li', [
              e(
                'span.health-folder-name',
                e(
                  'a',
                  {
                    href: file.sourceUrl,
                    rel: ['noopener', 'noreferrer'],
                    target: '_blank',
                  },
                  file.name,
                ),
              ),
              e('span.health-folder-meta', [
                [label, ...file.folderPath].join(' › '),
                ` · ${file.type} · created `,
                e(
                  'time',
                  { dateTime: file.createdTime, dataAgo: true },
                  file.createdTime.slice(0, 10),
                ),
              ]),
            ]),
          ),
        )
      : null,
  ]);
}

/** The page's body, `<content-health>` and all, as HTML. */
export function contentHealthBody(input: ContentHealthInput): string {
  return toHtml(contentHealthTree(input));
}

function contentHealthTree(input: ContentHealthInput): Element {
  const { report, state, insights, accessFindings, rootFolderId } = input;
  const root = (children: Child[]) =>
    e('content-health.not-content', { dataPagefindIgnore: 'true' }, children);
  if (!report && !state) {
    return root([
      e(
        'p.health-intro',
        'The next sync writes the report this page is built from. Check back after it has run.',
      ),
      insights ? insightsReport() : null,
    ]);
  }

  const view = buildHealthView(report, state);
  const files = view.files;
  /** The most urgent state any file is in, which the figure leads with. */
  const lead = files
    ? PRIORITIES.find((priority) => files.byPriority[priority] > 0)
    : undefined;
  const segments = files
    ? [
        ...PRIORITIES.map((priority) => ({
          id: priority as Priority | 'good',
          count: files.byPriority[priority],
        })),
        { id: 'good' as const, count: files.good },
      ]
    : [];
  const shown = segments.filter((segment) => segment.count > 0);
  const tasks = view.tiers.reduce((sum, tier) => sum + tier.tasks, 0);
  const notOnSite = view.onSite ? view.onSite.total - view.onSite.published : 0;

  /**
   * A priority's groups, with the files the site does not show apart from
   * the rest, under a heading each when both are there.
   */
  const blocks = (groups: HealthGroup[]) => {
    const off = groups.filter((group) => group.source === 'unpublished');
    const on = groups.filter((group) => group.source !== 'unpublished');
    if (off.length === 0 || on.length === 0) {
      return [{ heading: undefined, groups }];
    }
    return [
      { heading: 'Not on the site', groups: off },
      { heading: 'On the site', groups: on },
    ];
  };

  const overview = files
    ? e(
        'section.health-overview',
        {
          ariaLabelledBy: 'health-overview-title',
          dataPriority: lead ?? 'good',
        },
        [
          e('p.health-eyebrow', 'Whole knowledge base'),
          e('div.health-hero', [
            icon(ICONS[lead ?? 'good'], '2.25rem'),
            e(
              'p.health-hero-title#health-overview-title',
              lead
                ? [
                    e(
                      'span.health-hero-figure',
                      String(files.byPriority[lead]),
                    ),
                    ' ',
                    files.byPriority[lead] === 1 ? 'file' : 'files',
                    ' ',
                    HEADLINES[lead],
                  ]
                : 'Everything is in order',
            ),
            lead
              ? e('a.health-hero-go', { href: `#${lead}` }, [
                  'Start with these',
                  icon('down-arrow', '1rem'),
                ])
              : null,
          ]),
          e('p.health-hero-context', [
            view.onSite
              ? [
                  `${String(view.onSite.published)} of `,
                  plural(view.onSite.total, 'file'),
                  ' are on the site',
                  notOnSite > 0
                    ? [
                        `; ${String(notOnSite)} are not, under `,
                        e('a', { href: '#fix-next' }, 'Fix next'),
                        '. ',
                      ]
                    : '. ',
                ]
              : null,
            state
              ? [
                  'As of the sync on ',
                  e('time', { dateTime: state.generatedAt, dataAgo: true }, [
                    `${state.generatedAt.slice(0, 16).replace('T', ' ')} UTC`,
                  ]),
                  '.',
                ]
              : null,
          ]),
          view.owned
            ? e(
                'p.health-hero-context',
                view.owned.withoutOwner === 0
                  ? 'Every Google Doc names its owner.'
                  : `${String(view.owned.withoutOwner)} of ${plural(view.owned.documents, 'Google Doc')} ${view.owned.withoutOwner === 1 ? 'names' : 'name'} no owner.`,
              )
            : null,
          e(
            'p.health-stack-caption',
            `${plural(files.total, 'file')} in the published folders, each counted once by its most urgent task:`,
          ),
          e(
            'div.health-stack',
            {
              role: 'img',
              ariaLabel: shown
                .map(
                  (segment) =>
                    `${FILE_STATES[segment.id]}: ${String(segment.count)}`,
                )
                .join(', '),
            },
            shown.map((segment) =>
              e('span', {
                dataPriority: segment.id,
                style: `--share: ${String((segment.count / files.total) * 100)}%`,
                title: `${FILE_STATES[segment.id]}: ${String(segment.count)}`,
              }),
            ),
          ),
          e(
            'ul.health-legend',
            { ariaLabel: 'Files by state' },
            segments.map((segment) =>
              e('li', { dataPriority: segment.id }, [
                e('span.health-dot'),
                e('span', FILE_STATES[segment.id]),
                e('strong', String(segment.count)),
              ]),
            ),
          ),
        ],
      )
    : null;

  const toolbar = e('form.health-toolbar', { ariaLabel: 'Filter the tasks' }, [
    e('div.health-filters', [
      e('div.health-filter', [
        e('label', { htmlFor: 'health-filter-section' }, 'Section'),
        e('select#health-filter-section', { name: 'section' }, [
          e('option', { value: '' }, 'All sections'),
          view.sections.map((section) =>
            e('option', { value: section }, section),
          ),
        ]),
      ]),
      view.owned
        ? e('div.health-filter', [
            e('label', { htmlFor: 'health-filter-owner' }, 'Owner'),
            e('select#health-filter-owner', { name: 'owner' }, [
              e('option', { value: '' }, 'Anyone'),
              view.owned.withoutOwner > 0
                ? e('option', { value: NO_OWNER }, 'No owner')
                : null,
              view.owners.map((owner) => e('option', { value: owner }, owner)),
            ]),
          ])
        : null,
      e('div.health-filter-actions', [
        e(
          'button',
          { type: 'reset', dataClear: true, hidden: true },
          'Clear filters',
        ),
        e(
          'button',
          { type: 'button', dataCopy: true, hidden: true },
          'Copy link',
        ),
        e('button', { type: 'button', dataExpand: true }, 'Expand all'),
      ]),
    ]),
    e('nav.health-jump', { ariaLabel: 'Priorities' }, [
      e('span.health-jump-label', 'Jump to:'),
      e('ul', [
        view.tiers.map((tier) =>
          e('li', { dataPriority: tier.level.id }, [
            e('a', { href: `#${tier.level.id}` }, [
              icon(ICONS[tier.level.id], '1rem'),
              tier.level.label,
              e(
                'span.health-chip-count',
                { dataTierCount: tier.level.id },
                String(tier.tasks),
              ),
            ]),
          ]),
        ),
        view.drafts?.found
          ? e('li.health-jump-drafts', { dataWhole: true }, [
              e('a', { href: '#drafts' }, [
                view.drafts.label,
                e('span.health-chip-count', String(view.drafts.files.length)),
              ]),
            ])
          : null,
      ]),
    ]),
    e(
      'p.health-filter-status',
      { role: 'status', dataStatus: true },
      tasks > 0 && files
        ? `${plural(tasks, 'task')} in ${plural(files.total - files.good, 'file')}. A file can have more than one.`
        : null,
    ),
  ]);

  const tiers = view.tiers.map((tier) =>
    e(
      'section.health-tier',
      { id: tier.level.id, dataPriority: tier.level.id, dataTier: true },
      [
        e('h2', [
          icon(ICONS[tier.level.id], '1.25rem'),
          e('span', tier.level.label),
          e('span.health-tier-count', [
            e('span', { dataTierCount: tier.level.id }, String(tier.tasks)),
            ' ',
            e(
              'span',
              { dataTierUnit: true },
              tier.tasks === 1 ? 'task' : 'tasks',
            ),
          ]),
        ]),
        e('p.health-lede', tier.level.lede),
        tier.tasks === 0
          ? e('p.health-all-clear', { dataPriority: 'good' }, [
              icon(ICONS.good, '1.25rem'),
              tier.level.clear,
            ])
          : e(
              'p.health-all-clear',
              { dataPriority: 'good', dataFilterEmpty: true, hidden: true },
              [
                icon(ICONS.good, '1.25rem'),
                'Nothing at this priority for this filter.',
              ],
            ),
        blocks(tier.groups).map((block) =>
          e('div.health-block', { dataBlock: true }, [
            block.heading ? e('h3.health-block-heading', block.heading) : null,
            block.groups.map((group) =>
              healthGroup(
                group,
                tier.level.id === 'fix-now' &&
                  group.entries.length <= OPEN_UP_TO,
              ),
            ),
          ]),
        ),
        tier.clear.length > 0
          ? e('details.health-passed', { dataPriority: 'good' }, [
              e('summary', [
                icon(ICONS.good, '1rem'),
                tier.tasks === 0
                  ? `All clear on ${plural(tier.clear.length, 'check')}`
                  : `All clear on ${plural(tier.clear.length, 'other check')}`,
              ]),
              e(
                'ul',
                tier.clear.map((check) => e('li', check.title)),
              ),
            ])
          : null,
      ],
    ),
  );

  const folderAccess =
    accessFindings.length > 0
      ? e('section.health-tier#folder-access', { dataTier: true }, [
          e('h2', [e('span', 'Folder access')]),
          e(
            'p.health-lede',
            "Who may read each folder is set in the site's configuration. A folder without a rule is closed to everyone but the admins until one is added. Ask whoever maintains the site to change a rule.",
          ),
          e(
            'ul.health-folders',
            accessFindings.map((finding) => {
              const line = describeAccess(finding, rootFolderId);
              return e(
                'li',
                {
                  dataSection:
                    'trail' in finding && finding.folder !== rootFolderId
                      ? (finding.trail[0] ?? finding.name)
                      : ROOT_FOLDER_LABEL,
                },
                [
                  e(
                    'span.health-folder-name',
                    finding.code === 'rule-folder-missing'
                      ? line.name
                      : e(
                          'a',
                          {
                            href: `${PLATFORM_ROUTE_HREFS.accessReview}#folder-${finding.folder}`,
                          },
                          line.name,
                        ),
                  ),
                  e('span.health-folder-meta', `${line.where} · ${line.what}`),
                ],
              );
            }),
          ),
          e('p.health-footer', [
            'The ',
            e(
              'a',
              { href: PLATFORM_ROUTE_HREFS.accessReview },
              'access review',
            ),
            ' shows who may read every folder.',
          ]),
        ])
      : null;

  const leftOut =
    view.ignoredFolders.length > 0
      ? e('section.health-tier#left-out', { dataTier: true }, [
          e('h2', [e('span', 'Left out on purpose')]),
          e(
            'p.health-lede',
            'Folders the site is configured to leave out. Nothing in them is published. Ask whoever maintains the site if one of them should be.',
          ),
          e(
            'ul.health-folders',
            view.ignoredFolders.map((folder) =>
              e('li', { dataSection: sectionOf(folder) }, [
                e('span.health-folder-name', folder.name),
                e(
                  'span.health-folder-meta',
                  `${folderTrailText(folder.folderPath)} · ${plural(folder.items, 'item')}`,
                ),
              ]),
            ),
          ),
        ])
      : null;

  return root([
    e(
      'p.health-intro',
      'What to fix in Google Docs and Drive, most urgent first. A fixed task disappears after the next sync.',
    ),
    overview,
    report && report.summary.inspected < report.summary.documents
      ? e(
          'p.health-notice',
          `${String(report.summary.documents - report.summary.inspected)} documents have not been inspected yet. A full sync inspects every document.`,
        )
      : null,
    toolbar,
    e(
      'p.health-all-clear.health-filter-clear',
      { dataPriority: 'good', dataAllClear: true, hidden: true },
      [icon(ICONS.good, '1.25rem'), 'Nothing to do for this filter.'],
    ),
    tiers,
    view.drafts ? draftsList(view.drafts) : null,
    insights ? insightsReport() : null,
    folderAccess,
    leftOut,
    state
      ? e('p.health-footer', [
          `How the pages were made: ${plural(state.summary.conversion.markdown, 'Google Doc')} from Google's Markdown export, ${String(state.summary.conversion.html)} through its HTML export for images, tables or drawings, ${plural(state.summary.published.pdfs, 'PDF')} published as files with their text, ${plural(state.summary.published.sheets ?? 0, 'spreadsheet')} as tables, and ${plural(state.summary.published.media ?? 0, 'recording')} from their description in Drive.`,
        ])
      : null,
    e('p.health-footer', [
      'Browse ',
      e('a', { href: PLATFORM_ROUTE_HREFS.fullIndex }, 'all documents'),
      '.',
    ]),
  ]);
}
