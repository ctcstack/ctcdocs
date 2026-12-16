/**
 * The access review page's body, for admins (ADR-045).
 *
 * The page answers three questions. Who may read this folder or this
 * document: the folders as rows, each with its readers in words, the groups
 * the rules name as columns, and how each group comes to read it or why it
 * does not. What a reader in some groups may read: "Read as" dims, or
 * hides, the rest, and counts what is left. Where access is not what the
 * rules say: folders without a rule, documents that read narrower than
 * their folder, groups a rule names that a rule above does not, and rules
 * that drifted, first and in words; the content health page keeps them as
 * tasks.
 *
 * It names groups, never people: who is in a group is Google Admin's to say
 * (ADR-040). Without script every folder is listed, unfolded.
 *
 * A pure function of the review, so a Git project's build and a store
 * project's publisher draw the same page (ADR-053): the build places it in
 * the route, which carries the page's script and styles. Every text is set
 * as text, never as markup.
 */
import { PLATFORM_ROUTE_HREFS } from '@ctcstack/ctcdocs-core';
import type { Element } from 'hast';
import { toHtml } from 'hast-util-to-html';

import type {
  AccessReview,
  Attention,
  Mark,
  Reach,
  ReviewDocument,
  ReviewFolder,
} from './access-review-view.js';
import { type Child, e } from './html-tree.js';
import { starlightIcon as icon } from './starlight-icons.js';

export interface AccessReviewPageInput {
  /** The review, or none when the project has no access rules. */
  readonly review: AccessReview | undefined;
  /** Whether the site has an MCP server, which the rules decide too. */
  readonly mcp: boolean;
  /** Whether Drive decides who reads each document (ADR-059). */
  readonly fromDrive?: boolean;
}

/** Above this many folders, the tree opens on its top level. */
const UNFOLDED_UP_TO = 25;
const ROOT_NAME = 'Top of the Drive';

const plural = (count: number, one: string, many = `${one}s`) =>
  `${String(count)} ${count === 1 ? one : many}`;
const list = (items: readonly string[]) =>
  items.length <= 2
    ? items.join(' and ')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;

const REACHES: readonly { id: Reach; label: string }[] = [
  { id: 'members', label: 'Every member' },
  { id: 'groups', label: 'Some groups' },
  { id: 'admins', label: 'Admins only' },
];

const MARKS: Record<Exclude<Mark, 'none'>, string> = {
  here: 'Reads: the rule on this folder names it',
  above: 'Reads: a rule above names it',
  blocked: 'Named here but not by a rule above, so it admits no one here',
};
const EVERY_MEMBER_MARKS: Record<Exclude<Mark, 'none' | 'blocked'>, string> = {
  here: 'Every member reads it: the rule on this folder says so',
  above: 'Every member reads it: a rule above says so',
};

const anchorOf = (id: string) => `folder-${id}`;

/** A group address set as its name, then its domain, to wrap between. */
const parts = (address: string) => {
  const at = address.indexOf('@');
  return at < 0
    ? { name: address, domain: '' }
    : { name: address.slice(0, at), domain: address.slice(at) };
};
const readersText = (readers: ReviewFolder['readers']) =>
  readers === '*'
    ? 'Every member'
    : readers.length === 0
      ? 'Admins only'
      : list(readers);
const readersData = (readers: ReviewFolder['readers']) =>
  readers === '*' ? '*' : readers.join(' ');

function narrowerText(document: ReviewDocument): string {
  return document.narrower === 'move'
    ? `It moved here and keeps the readers it had, ${readersText(document.readers)}, until a rule on this folder or above is added or changed.`
    : `It keeps the readers it was published with, ${readersText(document.readers)}, until the next sync.`;
}

/** What an item of "Needs attention" says, after the folder it names. */
function attentionText(item: Attention): string {
  if (item.kind === 'narrower') {
    return item.document.narrower === 'move'
      ? `${item.document.title} moved here and keeps fewer readers than its folder until a rule on its new place is added or changed`
      : `${item.document.title} has fewer readers than its folder until the next sync`;
  }
  const { finding } = item;
  switch (finding.code) {
    case 'folder-without-rule':
      return `No rule: ${plural(finding.documents, 'document')} open to admins only until a rule names this folder or one above`;
    case 'rule-group-not-admitted-above':
      return `${list(finding.groups)} ${finding.groups.length === 1 ? 'is' : 'are'} named here but not by a rule above, so ${finding.groups.length === 1 ? 'it admits' : 'they admit'} no one here`;
    case 'rule-folder-missing':
      return `A rule names a folder the site does not have: update or remove it`;
    case 'rule-label-outdated':
      return `The rule still calls it “${finding.label}”`;
  }
}

const ruleSnippet = (row: ReviewFolder) =>
  row.ruleToAdd
    ? `{ "folder": ${JSON.stringify(row.ruleToAdd.folder)}, "label": ${JSON.stringify(row.ruleToAdd.label)}, "readers": [] }`
    : '';

/** The page's body, `<access-review>` and all, as HTML. */
export function accessReviewBody(input: AccessReviewPageInput): string {
  return toHtml(accessReviewTree(input));
}

function accessReviewTree({
  review,
  mcp,
  fromDrive,
}: AccessReviewPageInput): Element {
  const root = (children: Child[]) =>
    e(
      'access-review.not-content',
      {
        dataPagefindIgnore: 'true',
        dataAdmins: review?.admins.join(' '),
      },
      children,
    );
  if (fromDrive === true) {
    return root([
      e(
        'p.review-intro',
        'Google Drive decides who reads each document: a signed-in member reads here what Drive lets them open. Review who has access in Drive.',
      ),
    ]);
  }
  if (!review) {
    return root([
      e(
        'p.review-intro',
        'This site has no access rules: every signed-in member reads every document.',
      ),
    ]);
  }

  const rows = review.folders;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const nameOf = (row: ReviewFolder | undefined) =>
    row ? (row.root ? ROOT_NAME : row.name) : '';
  /** Each row's folders above it, by anchor, for folding and finding. */
  const ancestors = new Map<string, string[]>();
  for (const row of rows) {
    ancestors.set(
      row.id,
      row.parent === null
        ? []
        : [...(ancestors.get(row.parent) ?? []), anchorOf(row.parent)],
    );
  }
  /** Rows a reader is sent to from "Needs attention" stay unfolded. */
  const unfold = new Set(
    review.attention.flatMap((item) =>
      item.kind === 'narrower'
        ? (ancestors.get(item.folder.id) ?? [])
        : 'trail' in item.finding
          ? (ancestors.get(item.finding.folder) ?? [])
          : [],
    ),
  );
  const foldDeep = rows.length > UNFOLDED_UP_TO;

  /** Where a folder's readers come from, in words. */
  const origin = (row: ReviewFolder): string => {
    if (row.closed === 'no-rule') {
      return 'No rule on it or above';
    }
    const names = row.ruledBy.map((id) =>
      id === row.id ? 'this folder' : nameOf(byId.get(id)),
    );
    const from = `${row.ruledBy.length === 1 ? 'Rule' : 'Rules'} on ${list(names)}`;
    return row.closed === 'no-reader'
      ? `${from} name no group in common`
      : from;
  };

  const attentionPlace = (
    item: Attention,
  ): { name: string; href: string | undefined } => {
    if (item.kind === 'narrower') {
      return {
        name: nameOf(item.folder),
        href: `#${anchorOf(item.folder.id)}`,
      };
    }
    const { finding } = item;
    if (finding.code === 'rule-folder-missing') {
      return { name: finding.label, href: undefined };
    }
    const row = byId.get(finding.folder);
    return {
      name: row ? nameOf(row) : finding.name,
      href: row ? `#${anchorOf(row.id)}` : undefined,
    };
  };

  const total = review.documents.total;
  const warnings = review.attention.filter(
    (item) => item.tone === 'warning',
  ).length;
  const reached = REACHES.filter((reach) => review.documents[reach.id] > 0);

  const overview = e(
    'section.review-overview',
    { ariaLabelledBy: 'review-overview-title' },
    [
      e('p.review-eyebrow', 'Whole knowledge base'),
      e('p.review-hero-title#review-overview-title', [
        e('span.review-hero-figure', String(total)),
        ' ',
        total === 1 ? 'document' : 'documents',
        ', by who may read them',
      ]),
      total > 0
        ? e(
            'div.review-stack',
            {
              role: 'img',
              ariaLabel: reached
                .map(
                  (reach) =>
                    `${reach.label}: ${String(review.documents[reach.id])}`,
                )
                .join(', '),
            },
            reached.map((reach) =>
              e('span', {
                dataReach: reach.id,
                style: `--share: ${String((review.documents[reach.id] / total) * 100)}%`,
                title: `${reach.label}: ${String(review.documents[reach.id])}`,
              }),
            ),
          )
        : null,
      e(
        'ul.review-legend',
        { ariaLabel: 'Documents by who may read them' },
        REACHES.map((reach) =>
          e('li', { dataReach: reach.id }, [
            e('span.review-dot'),
            e('span', reach.label),
            e('strong', String(review.documents[reach.id])),
          ]),
        ),
      ),
      e('p.review-context', [
        review.admins.length === 1
          ? `The admin group, ${review.admins[0] ?? ''}, reads`
          : `The admin groups, ${list(review.admins)}, read`,
        ' everything, whatever the rules say. ',
        e(
          'span',
          { dataLive: true },
          'This page shows the rules this build was made with; who is in each group could not be read here. It is managed in Google Admin.',
        ),
      ]),
    ],
  );

  const rightNow = e(
    'section.review-attention',
    {
      ariaLabelledBy: 'review-now-title',
      dataTone: 'danger',
      dataNow: true,
      hidden: true,
    },
    [
      e('h2#review-now-title', [
        icon('error', '1.25rem'),
        e('span', 'Right now'),
        e('span.review-count', { dataNowCount: true }),
      ]),
      e('ul.review-attention-list', { dataNowList: true }),
    ],
  );

  const attention = e(
    'section.review-attention',
    {
      ariaLabelledBy: 'review-attention-title',
      dataTone: warnings > 0 ? 'warning' : 'note',
    },
    review.attention.length === 0
      ? e('p.review-all-clear', { dataTone: 'good' }, [
          icon('approve-check-circle', '1.25rem'),
          e(
            'span#review-attention-title',
            'Nothing needs attention: every folder has a rule, and every document reads as its folder.',
          ),
        ])
      : [
          e('h2#review-attention-title', [
            icon(warnings > 0 ? 'warning' : 'information', '1.25rem'),
            e('span', 'Needs attention'),
            e('span.review-count', String(review.attention.length)),
          ]),
          e(
            'ul.review-attention-list',
            review.attention.map((item) => {
              const place = attentionPlace(item);
              return e('li', { dataTone: item.tone }, [
                icon(item.tone === 'warning' ? 'warning' : 'pencil', '1rem'),
                e('span', [
                  place.href
                    ? e('a', { href: place.href, dataGoto: true }, place.name)
                    : e('strong', place.name),
                  ' — ',
                  attentionText(item),
                ]),
              ]);
            }),
          ),
          e('p.review-attention-tasks', [
            'The ',
            e(
              'a',
              { href: `${PLATFORM_ROUTE_HREFS.contentHealth}#folder-access` },
              'content health page',
            ),
            " lists the folders among its tasks. A rule is changed in the site's configuration and takes effect with the next deploy.",
          ]),
        ],
  );

  const toolbar = e(
    'form.review-toolbar',
    {
      ariaLabel: 'Read the folders as a reader would',
      hidden: true,
      dataToolbar: true,
    },
    [
      review.groups.length > 0
        ? e('fieldset.review-as', [
            e('legend', 'Read as'),
            e(
              'div.review-chips',
              review.groups.map((group) =>
                e(
                  'button.review-chip',
                  { type: 'button', ariaPressed: 'false', dataAs: group },
                  group,
                ),
              ),
            ),
          ])
        : null,
      e('fieldset.review-as', { dataKeyChips: true, hidden: true }, [
        e('legend', 'Or as a machine key'),
        e('div.review-chips'),
      ]),
      e('div.review-tools', [
        e('div.review-find', [
          e('label', { htmlFor: 'review-find' }, 'Find a document or folder'),
          e('input#review-find', {
            type: 'search',
            name: 'q',
            autoComplete: 'off',
            spellCheck: 'false',
          }),
        ]),
        e('label.review-hide', { hidden: true, dataHideLabel: true }, [
          e('input', { type: 'checkbox', name: 'hide' }),
          'Hide what they cannot read',
        ]),
        e('div.review-actions', [
          e(
            'button',
            { type: 'button', dataClear: true, hidden: true },
            'Clear',
          ),
          e(
            'button',
            { type: 'button', dataCopy: true, hidden: true },
            'Copy link',
          ),
          e('button', { type: 'button', dataExpand: true }, 'Expand all'),
        ]),
      ]),
      e('p.review-status', { role: 'status', dataStatus: true }),
    ],
  );

  const folderRow = (row: ReviewFolder): Element => {
    const narrower = row.direct.filter((document) => document.narrower);
    const above = ancestors.get(row.id) ?? [];
    return e(
      'tr',
      {
        id: anchorOf(row.id),
        dataRow: true,
        dataDepth: String(row.depth),
        dataAncestors: above.join(' '),
        dataReaders: readersData(row.readers),
        dataReach: row.reach,
        dataClass: row.classId,
        dataName: nameOf(row),
        style: `--depth: ${String(row.depth)}`,
        dataDefaultFolded:
          foldDeep &&
          above.some((anchor) => !unfold.has(anchor)) &&
          row.depth > 0
            ? ''
            : undefined,
      },
      [
        e('th', { scope: 'row' }, [
          e('span.review-folder', [
            row.hasChildren
              ? e('button.review-twisty', {
                  type: 'button',
                  ariaExpanded: 'true',
                  ariaLabel: `Subfolders of ${nameOf(row)}`,
                  dataToggle: true,
                })
              : e('span.review-twisty-space'),
            row.href
              ? e('a', { href: row.href }, nameOf(row))
              : e('span', nameOf(row)),
          ]),
          e('span.review-folder-count', [
            plural(row.documents, 'document'),
            row.root ? ' in all' : null,
          ]),
          e('span.review-cannot', { dataCannot: true, hidden: true }, [
            'Cannot open',
          ]),
        ]),
        e('td.review-readers', [
          e('p.review-readers-line', { dataReach: row.reach }, [
            e('span.review-dot'),
            e('strong', readersText(row.readers)),
            ' ',
            e('span.review-people', { dataPeople: true, hidden: true }),
          ]),
          e('p.review-narrower', {
            dataTone: 'danger',
            dataLiveNote: true,
            hidden: true,
          }),
          e('p.review-origin', [
            origin(row),
            row.drive
              ? [
                  ' · ',
                  e(
                    'a',
                    {
                      href: row.drive,
                      rel: ['noopener', 'noreferrer'],
                      target: '_blank',
                    },
                    ['Open in Drive', icon('external', '0.75rem')],
                  ),
                ]
              : null,
          ]),
          narrower.map((document) =>
            e('p.review-narrower', { dataTone: 'warning' }, [
              icon('warning', '1rem'),
              e('span', [
                e('a', { href: document.href }, document.title),
                ' has fewer readers than its folder. ',
                narrowerText(document),
              ]),
            ]),
          ),
          row.direct.length > 0
            ? e('details.review-documents', { dataDocuments: true }, [
                e(
                  'summary',
                  `${plural(row.direct.length, 'document')} directly in it`,
                ),
                e(
                  'ul',
                  row.direct.map((document) =>
                    e(
                      'li',
                      {
                        dataTitle: document.title,
                        dataReaders: readersData(document.readers),
                      },
                      [
                        e('a', { href: document.href }, document.title),
                        document.narrower
                          ? e(
                              'span.review-badge',
                              readersText(document.readers),
                            )
                          : null,
                        e(
                          'span.review-cannot',
                          { dataCannot: true, hidden: true },
                          'Cannot open',
                        ),
                      ],
                    ),
                  ),
                ),
              ])
            : null,
          row.ruleToAdd
            ? e('details.review-rule', { dataRule: true }, [
                e('summary', 'Rule to add'),
                e('pre', ruleSnippet(row)),
                e(
                  'button',
                  { type: 'button', dataCopyRule: true, hidden: true },
                  'Copy rule',
                ),
                e('p', [
                  'Add it to ',
                  e('code', 'access.rules'),
                  ' with the groups that may read the folder in ',
                  e('code', 'readers'),
                  ', or ',
                  e('code', '["*"]'),
                  ' for every member. The configuration refuses it until they are written.',
                ]),
              ])
            : null,
        ]),
        e(
          'td.review-cell',
          { dataMark: row.everyMember },
          row.everyMember !== 'none' && row.everyMember !== 'blocked'
            ? e(
                'span.review-mark',
                { title: EVERY_MEMBER_MARKS[row.everyMember] },
                e('span.sr-only', EVERY_MEMBER_MARKS[row.everyMember]),
              )
            : null,
        ),
        review.groups.map((group) => {
          const mark = row.groups[group] ?? 'none';
          return e(
            'td.review-cell',
            { dataMark: mark, dataCol: group },
            mark !== 'none'
              ? e(
                  'span.review-mark',
                  { title: MARKS[mark] },
                  e('span.sr-only', MARKS[mark]),
                )
              : null,
          );
        }),
      ],
    );
  };

  const table = e(
    'div.review-table-wrap',
    {
      role: 'region',
      ariaLabelledBy: 'review-table-title',
      tabIndex: 0,
    },
    [
      e('table.review-table', [
        e('caption#review-table-title', 'Who may read each folder'),
        e('thead', [
          e('tr', [
            e('th', { scope: 'col' }, 'Folder'),
            e('th', { scope: 'col' }, 'Readers'),
            e('th.review-col', { scope: 'col' }, 'Every member'),
            review.groups.map((group) =>
              e('th.review-col', { scope: 'col', dataCol: group }, [
                e('span.review-col-name', parts(group).name),
                e('span.review-col-domain', parts(group).domain),
                e('span.review-col-count', {
                  dataGroupCount: true,
                  hidden: true,
                }),
              ]),
            ),
          ]),
        ]),
        e('tbody', rows.map(folderRow)),
      ]),
    ],
  );

  const key = e('ul.review-key', { ariaLabel: 'What the marks mean' }, [
    e('li', [
      e('span.review-mark', { dataMark: 'here', ariaHidden: 'true' }),
      'The rule on this folder names it',
    ]),
    e('li', [
      e('span.review-mark', { dataMark: 'above', ariaHidden: 'true' }),
      'A rule above names it',
    ]),
    e('li', [
      e('span.review-mark', { dataMark: 'blocked', ariaHidden: 'true' }),
      'Named here, not above: admits no one',
    ]),
  ]);

  const keys = e(
    'section.review-keys',
    { ariaLabelledBy: 'review-keys-title', dataKeys: true, hidden: true },
    [
      e('h2#review-keys-title', 'Machine keys'),
      e(
        'p.review-keys-lede',
        'A key reads as the groups it was issued, never as an admin, and lasts 90 days at most. Choose one under "Read as" to see what it opens.',
      ),
      e('ul', { dataKeyList: true }),
    ],
  );

  const how = e('section.review-how#how-access-works', [
    e('h2', 'How access works'),
    e('ul', [
      e('li', [
        "A folder's readers are the groups every rule on it and above names. A rule below can only narrow what a rule above allows; ",
        e('code', '*'),
        ' is every signed-in member.',
      ]),
      e(
        'li',
        'A folder with no rule on it or above is open to admins only, until a rule names it.',
      ),
      e(
        'li',
        'A document reads as its folder. One moved in Drive to a place with more readers keeps the readers it had until a rule on its new place is added or changed.',
      ),
      e(
        'li',
        "Every member sees every document's title in navigation and indexes; only readers see its text.",
      ),
      e(
        'li',
        'A rule change takes effect with the deploy that carries it. A change of group membership reaches the site within about ten minutes.',
      ),
      e(
        'li',
        `These rules decide what this site${mcp ? ' and its MCP server' : ''} serve. Drive's own sharing is set apart, in Drive, and everyone who can read the project repository reads every folder.`,
      ),
    ]),
  ]);

  return root([
    e('p.review-intro', [
      `Who may read each folder on this site${mcp ? ', and through its MCP server' : ''}, by Google group. Drive's own sharing and the project repository are not covered; see `,
      e('a', { href: '#how-access-works' }, 'how access works'),
      '.',
    ]),
    overview,
    rightNow,
    attention,
    toolbar,
    table,
    key,
    keys,
    how,
    e('p.review-footer', [
      'Browse ',
      e('a', { href: PLATFORM_ROUTE_HREFS.fullIndex }, 'all documents'),
      ', or see the ',
      e('a', { href: PLATFORM_ROUTE_HREFS.contentHealth }, 'content health'),
      ' page.',
    ]),
  ]);
}
