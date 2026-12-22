import {
  driveReader,
  type MapDocument,
  type StoreMap,
} from '@ctcstack/ctcdocs-sync/store';
import { describe, expect, it } from 'vitest';

import {
  ADMINS_CLASS,
  MEMBERS_CLASS,
  type AccessMapFile,
} from '../access-map.js';
import { mayRead, recordedClasses, type Reader } from '../decide.js';
import {
  ACCESS,
  ALPHA_IMAGE,
  BETA_PARTS,
  CLASS,
  MD_HASH,
  PDF_FILE,
  SHARED_IMAGE,
  SHORT_ID,
  VIEW_NAVIGATION,
  STORE_MAP,
} from './test-support.js';
import { storeView, type NavigationNode } from './view.js';

const TEAM = `store-${CLASS.team}`;

describe('storeView', () => {
  const view = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION);
  const entry = (path: string) => view.entries.get(path);

  it('opens the home page and the full index to every member, each drawn for its reader', () => {
    expect(entry('/')).toEqual({
      class: MEMBERS_CLASS,
      target: { kind: 'home' },
    });
    expect(entry('/documents/')).toEqual({
      class: MEMBERS_CLASS,
      target: { kind: 'documents' },
    });
  });

  it("decides each document by its class's rules in the deployed configuration", () => {
    expect(entry('/guides/alpha/')).toEqual({
      class: MEMBERS_CLASS,
      target: {
        kind: 'page',
        parts: undefined,
        facts: {
          kind: 'document',
          title: 'Alpha',
          modified: '2026-12-01T10:00:00.000Z',
          address: 'guides/alpha',
          shortId: SHORT_ID.alpha,
          trail: [{ label: 'Guides', href: '/guides/' }],
          source: 'https://docs.google.com/document/d/doc-alpha/edit',
          sourceLabel: 'Open in Google Docs',
        },
      },
    });
    expect(entry('/guides/team/beta/')?.target).toMatchObject({
      parts: BETA_PARTS,
      facts: {
        trail: [
          { label: 'Guides', href: '/guides/' },
          { label: 'Team', href: '/guides/team/' },
        ],
      },
    });
    expect(entry('/guides/team/beta/')?.class).toBe(TEAM);
    expect(view.classes).toEqual({
      [TEAM]: { id: TEAM, readers: ['team@example.com'] },
    });
    // Its class names the guides rule alone, but it sits under the team's.
    expect(entry('/guides/team/gamma/')?.class).toBe(ADMINS_CLASS);
  });

  it('gives each format the shell of its frame, with what the frame shows', () => {
    const facts = (path: string) => {
      const target = entry(path)?.target;
      return target?.kind === 'page' ? target.facts : undefined;
    };
    expect(facts('/guides/handbook/')).toMatchObject({
      kind: 'pdf',
      pdfFile: `/${PDF_FILE}`,
      pdfFacts: '12 pages · 1.5 MB',
      sourceLabel: 'Open in Google Drive',
    });
    expect(facts('/guides/talk/')).toMatchObject({
      kind: 'video',
      mediaPlayer: 'https://drive.google.com/file/d/video-1/preview',
      mediaShape: '1080 / 1920',
    });

    const pdf = STORE_MAP.documents[SHORT_ID.pdf];
    const video = STORE_MAP.documents[SHORT_ID.video];
    if (pdf?.pdf === undefined || video?.media === undefined) {
      throw new Error('The test map has no PDF or recording.');
    }
    // Each in the PDF's place, at an address of its own.
    const kindOf = (document: MapDocument) =>
      storeView(
        {
          ...STORE_MAP,
          documents: {
            ...STORE_MAP.documents,
            [SHORT_ID.pdf]: { ...document, address: 'guides/probe' },
          },
        },
        ACCESS,
        VIEW_NAVIGATION,
      ).entries.get('/guides/probe/')?.target;
    const withoutPdf = Object.fromEntries(
      Object.entries(pdf).filter(([key]) => key !== 'pdf'),
    ) as Omit<MapDocument, 'pdf'>;
    expect(
      kindOf({ ...pdf, files: [], pdf: { bytes: 1, pages: null } }),
    ).toMatchObject({ facts: { kind: 'pdf-large', pdfFacts: '1 KB' } });
    expect(
      kindOf({ ...video, media: { ...video.media, vids: true } }),
    ).toMatchObject({
      facts: { kind: 'vids', sourceLabel: 'Open in Google Vids' },
    });
    expect(
      kindOf({
        ...video,
        format: 'audio',
        media: { ...video.media, kind: 'audio', width: null, height: null },
      }),
    ).toMatchObject({ facts: { kind: 'audio' } });
    expect(
      kindOf({
        ...withoutPdf,
        format: 'sheet',
        files: [],
        source: 'https://docs.google.com/spreadsheets/d/s/edit',
        sheet: { sheets: 1, formulas: 0, googleSheet: true },
      }),
    ).toMatchObject({
      facts: { kind: 'sheet', sourceLabel: 'Open in Google Sheets' },
    });
    // A spreadsheet that records no fact is told by its address.
    expect(
      kindOf({
        ...withoutPdf,
        format: 'sheet',
        files: [],
        source: 'https://docs.google.com/spreadsheets/d/s/edit',
        sheet: { sheets: 1, formulas: 0 },
      }),
    ).toMatchObject({ facts: { sourceLabel: 'Open in Google Sheets' } });
  });

  it('serves a projection while it carries the hash the map names', () => {
    expect(entry('/guides/team/beta/index.md')).toEqual({
      class: TEAM,
      target: {
        kind: 'markdown',
        key: `md/${SHORT_ID.beta}.md`,
        hash: MD_HASH.beta,
      },
    });
  });

  it('admits a file for any document that shows it', () => {
    expect(entry(`/${SHARED_IMAGE}`)).toEqual({
      class: [MEMBERS_CLASS, TEAM].sort(),
      target: { kind: 'file', key: SHARED_IMAGE },
    });
    expect(entry(`/${ALPHA_IMAGE}`)?.class).toBe(MEMBERS_CLASS);
  });

  it('leads a permanent link and an old address where the document is, under its class', () => {
    expect(entry(`/d/${SHORT_ID.beta}/`)).toEqual({
      class: TEAM,
      target: { kind: 'redirect', location: '/guides/team/beta/' },
    });
    expect(entry('/old/alpha/')).toEqual({
      class: MEMBERS_CLASS,
      target: { kind: 'redirect', location: '/guides/alpha/' },
    });
  });

  it('never lets a redirect take a path a document answers', () => {
    const taken = storeView(
      { ...STORE_MAP, redirects: { 'guides/alpha': SHORT_ID.beta } },
      ACCESS,
      VIEW_NAVIGATION,
    );
    expect(taken.entries.get('/guides/alpha/')?.target.kind).toBe('page');
  });

  it('narrows a document at once when the rule its class names is gone', () => {
    const narrowed = storeView(
      STORE_MAP,
      {
        ...ACCESS,
        rules: [{ folder: 'guides', readers: ['*'] }],
      },
      VIEW_NAVIGATION,
    );
    // The team rule is gone: its documents no longer match their place.
    expect(narrowed.entries.get('/guides/team/beta/')?.class).toBe(
      ADMINS_CLASS,
    );
    expect(narrowed.classes).toEqual({});
  });

  it('opens every document to every member without an access section', () => {
    const open = storeView(STORE_MAP, undefined, VIEW_NAVIGATION);
    expect(
      [...open.entries.values()].every(
        (found) => found.class === MEMBERS_CLASS,
      ),
    ).toBe(true);
  });
});

describe('the navigation of a map', () => {
  const view = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION);
  const shape = (nodes: readonly NavigationNode[]): unknown[] =>
    nodes.map((node) =>
      node.kind === 'group'
        ? { [node.label]: shape(node.entries) }
        : `${node.label} ${node.href} ${node.class}`,
    );

  it('lists the documents it serves, folders first, each with its class', () => {
    expect(shape(view.navigation)).toEqual([
      {
        Guides: [
          {
            Team: [
              `Beta /guides/team/beta/ ${TEAM}`,
              `Gamma /guides/team/gamma/ ${ADMINS_CLASS}`,
            ],
          },
          `Handbook /guides/handbook/ ${MEMBERS_CLASS}`,
          `Talk /guides/talk/ ${MEMBERS_CLASS}`,
        ],
      },
    ]);
    expect(view.navigationClasses).toEqual(
      [ADMINS_CLASS, MEMBERS_CLASS, TEAM].sort(),
    );
  });

  it("marks a page that is not a Google Doc with its format's badge", () => {
    const guides = view.navigation[0];
    const links =
      guides?.kind === 'group'
        ? guides.entries.filter((node) => node.kind === 'link')
        : [];
    expect(links.map((node) => node.kind === 'link' && node.badge)).toEqual([
      { format: 'pdf', text: 'PDF' },
      { format: 'video', text: 'Video' },
    ]);
  });

  it("orders by a landing title, then an editor's number, and puts the root's documents first", () => {
    const document = STORE_MAP.documents[SHORT_ID.beta] as MapDocument;
    const ordered = storeView(
      {
        ...STORE_MAP,
        folders: {
          ...STORE_MAP.folders,
          later: { parent: 'root', label: 'Later/', order: 2 },
          first: { parent: 'root', label: 'First', order: 1 },
        },
        documents: {
          ...STORE_MAP.documents,
          a11111: {
            ...document,
            address: 'later/z',
            title: 'Zeta',
            folder: 'later',
            class: CLASS.guides,
          },
          a22222: {
            ...document,
            address: 'later/readme',
            title: 'readme',
            folder: 'later',
            class: CLASS.guides,
          },
          a33333: {
            ...document,
            address: 'later/y',
            title: 'Ypsilon',
            folder: 'later',
            class: CLASS.guides,
            order: 1,
          },
          a44444: {
            ...document,
            address: 'first/x',
            title: 'X',
            folder: 'first',
            class: CLASS.guides,
          },
          a55555: {
            ...document,
            address: 'top',
            title: 'Top',
            folder: 'root',
            class: CLASS.guides,
          },
        },
      },
      undefined,
      VIEW_NAVIGATION,
    );
    expect(
      ordered.navigation.map((node) =>
        node.kind === 'group'
          ? [node.label, node.entries.map((entry) => entry.label)]
          : node.label,
      ),
    ).toEqual([
      ['General', ['Top']],
      ['First', ['X']],
      ['Later', ['readme', 'Ypsilon', 'Zeta']],
      ['Guides', ['Team', 'Handbook', 'Talk']],
    ]);
  });

  it('leaves out a document whose page is not rendered, and a folder left empty', () => {
    const unrendered = Object.fromEntries(
      Object.entries(STORE_MAP.documents).map(([shortId, document]) => [
        shortId,
        document.folder === 'team'
          ? (Object.fromEntries(
              Object.entries(document).filter(([key]) => key !== 'parts'),
            ) as unknown as MapDocument)
          : document,
      ]),
    );
    const navigation = storeView(
      { ...STORE_MAP, documents: unrendered },
      ACCESS,
      VIEW_NAVIGATION,
    ).navigation;
    expect(shape(navigation)).toEqual([
      {
        Guides: [
          `Handbook /guides/handbook/ ${MEMBERS_CLASS}`,
          `Talk /guides/talk/ ${MEMBERS_CLASS}`,
        ],
      },
    ]);
  });
});

describe('folder pages', () => {
  const view = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION);
  const entry = (path: string) => view.entries.get(path);

  it('serves a folder holding a served document, read by any class below it', () => {
    expect(entry('/guides/')).toEqual({
      class: [ADMINS_CLASS, MEMBERS_CLASS, TEAM].sort(),
      target: {
        kind: 'folder',
        folder: 'guides',
        facts: {
          title: 'Guides',
          address: 'guides',
          shortId: SHORT_ID.guides,
          trail: [],
        },
      },
    });
    expect(entry('/guides/team/')).toMatchObject({
      class: [ADMINS_CLASS, TEAM].sort(),
      target: {
        facts: { trail: [{ label: 'Guides', href: '/guides/' }] },
      },
    });
    expect(entry(`/d/${SHORT_ID.team}/`)).toEqual({
      class: [ADMINS_CLASS, TEAM].sort(),
      target: { kind: 'redirect', location: '/guides/team/' },
    });
    expect(view.navigation[0]).toMatchObject({
      page: {
        href: '/guides/',
        label: 'Overview',
        title: 'Guides: Overview',
      },
      namesake: false,
    });
  });

  it('serves no folder page while the project draws none, or for a folder without a served document', () => {
    const off = storeView(STORE_MAP, ACCESS, {
      ...VIEW_NAVIGATION,
      folderPages: false,
    });
    expect(off.entries.get('/guides/')).toBeUndefined();
    expect(off.entries.get(`/d/${SHORT_ID.guides}/`)).toBeUndefined();
    expect(off.listings.size).toBe(0);
    expect(
      (off.entries.get('/guides/alpha/')?.target as { facts: unknown }).facts,
    ).toMatchObject({ trail: [{ label: 'Guides' }] });
    expect(off.navigation[0]).not.toHaveProperty('page');

    const unrendered = Object.fromEntries(
      Object.entries(STORE_MAP.documents).map(([shortId, document]) => [
        shortId,
        document.folder === 'team'
          ? (Object.fromEntries(
              Object.entries(document).filter(([key]) => key !== 'parts'),
            ) as unknown as MapDocument)
          : document,
      ]),
    );
    const empty = storeView(
      { ...STORE_MAP, documents: unrendered },
      ACCESS,
      VIEW_NAVIGATION,
    );
    expect(empty.entries.get('/guides/team/')).toBeUndefined();
    expect(empty.entries.get(`/d/${SHORT_ID.team}/`)).toBeUndefined();
    expect(empty.entries.get('/guides/')?.class).toBe(MEMBERS_CLASS);
    // The trail of a document in it names it without a link.
    const beta = empty.entries.get('/guides/team/beta/')?.target;
    expect(beta).toMatchObject({
      facts: {
        trail: [{ label: 'Guides', href: '/guides/' }, { label: 'Team' }],
      },
    });
  });

  it('names a folder in a trail as a Git project does, without a trailing slash', () => {
    const slashed = storeView(
      {
        ...STORE_MAP,
        folders: {
          ...STORE_MAP.folders,
          guides: {
            parent: 'root',
            label: 'Guides/',
            order: null,
            address: 'guides',
            shortId: SHORT_ID.guides,
          },
        },
      },
      ACCESS,
      VIEW_NAVIGATION,
    );
    expect(slashed.entries.get('/guides/team/')?.target).toMatchObject({
      facts: { trail: [{ label: 'Guides', href: '/guides/' }] },
    });
  });

  it("lists a folder's folders with their counts by class, then its documents, in order", () => {
    expect(view.listings.get('guides')).toEqual([
      {
        kind: 'folder',
        href: '/guides/team/',
        label: 'Team',
        counts: new Map([
          [TEAM, 1],
          [ADMINS_CLASS, 1],
        ]),
      },
      {
        kind: 'document',
        href: '/guides/handbook/',
        label: 'Handbook',
        format: 'pdf',
        modified: '2026-12-01T10:00:00.000Z',
        class: MEMBERS_CLASS,
      },
      {
        kind: 'document',
        href: '/guides/talk/',
        label: 'Talk',
        format: 'video',
        modified: '2026-12-01T10:00:00.000Z',
        class: MEMBERS_CLASS,
      },
    ]);
    const described = storeView(
      {
        ...STORE_MAP,
        documents: {
          ...STORE_MAP.documents,
          [SHORT_ID.pdf]: {
            ...(STORE_MAP.documents[SHORT_ID.pdf] as MapDocument),
            description: '  Rules\n  for   all ',
          },
        },
      },
      ACCESS,
      VIEW_NAVIGATION,
    );
    expect(described.listings.get('guides')?.[1]).toMatchObject({
      description: 'Rules for all',
    });
  });
});

describe('agent indexes', () => {
  const view = storeView(STORE_MAP, ACCESS, VIEW_NAVIGATION);

  it("answers the site's index for every member and a top-level folder's index for the readers of its page", () => {
    expect(view.entries.get('/llms.txt')).toEqual({
      class: MEMBERS_CLASS,
      target: { kind: 'index', path: '/llms.txt' },
    });
    expect(view.entries.get('/guides/llms.txt')).toEqual({
      class: view.entries.get('/guides/')?.class,
      target: { kind: 'index', path: '/guides/llms.txt' },
    });
    expect(view.entries.get('/guides/team/llms.txt')).toBeUndefined();
  });

  it('indexes each served document by its address, and no section without a folder page', () => {
    expect(view.indexed.get('guides/handbook')).toEqual({
      title: 'Handbook',
      format: 'pdf',
    });
    expect(view.indexed.get('guides/team/beta')).toMatchObject({
      title: 'Beta',
    });
    expect(view.indexed.has('guides/alpha')).toBe(false);
    const off = storeView(STORE_MAP, ACCESS, {
      ...VIEW_NAVIGATION,
      folderPages: false,
    });
    expect(off.entries.get('/llms.txt')?.class).toBe(MEMBERS_CLASS);
    expect(off.entries.get('/guides/llms.txt')).toBeUndefined();
  });
});

describe('a store view when Drive decides access (ADR-059)', () => {
  // Each document in a class of its own, as a publish files it.
  const ids = Object.keys(STORE_MAP.documents).sort();
  const classOf = (shortId: string) =>
    (ids.indexOf(shortId) + 1).toString(16).padStart(16, '0');
  const driveMap: StoreMap = {
    ...STORE_MAP,
    classes: Object.fromEntries(
      ids.map((id) => [classOf(id), { rules: [], document: id }]),
    ),
    documents: Object.fromEntries(
      Object.entries(STORE_MAP.documents).map(([id, entry]) => [
        id,
        { ...entry, class: classOf(id) },
      ]),
    ),
  };
  const DRIVE = { source: 'drive' as const, admins: ACCESS.admins, rules: [] };
  const view = storeView(driveMap, DRIVE, VIEW_NAVIGATION);
  const decisions = {
    admins: ACCESS.admins,
    classes: view.classes,
    fromDrive: true,
  } as unknown as AccessMapFile;
  const person = (groups: string[]): Reader => ({
    kind: 'person',
    sub: 'reader',
    groups,
  });
  const pageClass = (path: string): string => {
    const found = view.entries.get(path)?.class;
    return typeof found === 'string' ? found : '';
  };
  const alpha = pageClass('/guides/alpha/');
  const beta = pageClass('/guides/team/beta/');

  it("puts each document in its own class, read by its document's Drive reader", () => {
    expect(view.fromDrive).toBe(true);
    expect(alpha).toBe(`store-${classOf(SHORT_ID.alpha)}`);
    expect(view.classes[alpha]?.readers).toEqual([driveReader(SHORT_ID.alpha)]);
    expect(beta).not.toBe(alpha);
  });

  it('admits a reader to the documents Drive lets them read, and no other', () => {
    const reader = person([driveReader(SHORT_ID.alpha)]);
    expect(mayRead(decisions, reader, alpha, false)).toBe(true);
    expect(mayRead(decisions, reader, beta, false)).toBe(false);
    expect(mayRead(decisions, reader, alpha, true)).toBe(false);
  });

  it("keeps admins to the admins' pages and what Drive lets them read", () => {
    const admin = person(['admins@example.com']);
    expect(mayRead(decisions, admin, ADMINS_CLASS, false)).toBe(true);
    expect(mayRead(decisions, admin, alpha, false)).toBe(false);
    expect(recordedClasses(decisions, admin, false)).toEqual(['drive']);
    const sharing = person(['admins@example.com', driveReader(SHORT_ID.beta)]);
    expect(mayRead(decisions, sharing, beta, false)).toBe(true);
    // A record of use never lists a reader's Drive access.
    expect(recordedClasses(decisions, sharing, false)).toEqual(['drive']);
  });

  it("admits admins only to a document filed under another document's class", () => {
    const misfiled = storeView(
      {
        ...driveMap,
        documents: {
          ...driveMap.documents,
          [SHORT_ID.beta]: {
            ...(driveMap.documents[SHORT_ID.beta] as MapDocument),
            class: classOf(SHORT_ID.alpha),
          },
        },
      },
      DRIVE,
      VIEW_NAVIGATION,
    );
    expect(misfiled.entries.get('/guides/team/beta/')?.class).toBe(
      ADMINS_CLASS,
    );
    expect(misfiled.entries.get('/guides/alpha/')?.class).toBe(alpha);
  });

  it('admits admins only to a map whose classes rules filed', () => {
    const ruled = storeView(STORE_MAP, DRIVE, VIEW_NAVIGATION);
    expect(
      [...ruled.entries.values()]
        .filter((found) => found.target.kind === 'page')
        .every((found) => found.class === ADMINS_CLASS),
    ).toBe(true);
  });
});
