/**
 * The publish's assembly step (ADR-053): the manifest, the map and the
 * `md/` objects a publish writes, from its plan and the documents it
 * converted.
 *
 * - A document the plan exports takes the facts its conversion returned; one
 *   it keeps takes the facts the current manifest holds. Either way its place
 *   comes from the plan.
 * - Readers follow the rules the sync records them by (`documentReaders`),
 *   so a move that would widen them waits for a rule in either pipeline. A
 *   class names the rules on the document's chain and, while a move waits,
 *   the groups it had.
 * - A document's `md/` object and its rendered parts are made again only when
 *   its text, title, description, class or short ID changed, when a link of
 *   its shows another address, or when the projection, the renderer or the
 *   project's rules for headers and titles did. Its description and labels
 *   are read from the same text then (ADR-061).
 *   Every other document keeps the objects it has, and its text is not read.
 * - A link to another document shows that document's address only when the
 *   target's rules are among the linking document's and no move of the
 *   target waits; any other stays its permanent link, so neither view names
 *   an address its reader may not be able to open. A link to a folder stays
 *   its permanent link.
 *
 * It decides nothing about access on its own: the check step reads what it
 * returns apart from this code before anything is written. Nothing here
 * writes the bucket.
 */
import {
  type AccessConfiguration,
  type AccessRule,
  type ContentHealthConfiguration,
  DRIVE_SOURCE,
  parseCorpusStructure,
  permanentLinkPath,
  type PublishedReaders,
} from '@ctcstack/ctcdocs-core';
import {
  PUBLISHED_MARKDOWN_VERSION,
  publishedMarkdownBody,
} from '@ctcstack/ctcdocs-core/published-markdown';

import { documentName } from '../google/drive-types.js';
import type { InventorySelection } from '../inventory/inventory-graph.js';
import { CONVERTER_VERSION, NORMALIZER_VERSION } from '../manifest.js';
import { parseOrderedLabel } from '../ordered-label.js';
import { heldRecords } from '../planning/held-records.js';
import { documentReaders } from '../planning/published-readers.js';
import type { StorePlan } from '../planning/store-plan.js';
import { classId, type StoreClass } from '../store/access.js';
import {
  parsePublishedManifest,
  type PublishedDocument,
  type PublishedFolder,
  type PublishedManifest,
  storeIndexOfDocuments,
  STORE_MANIFEST_SCHEMA_VERSION,
} from '../store/manifest.js';
import { mapOfManifest, parseStoreMap, type StoreMap } from '../store/map.js';
import { canonicalJson, sha256Hex } from '../store/canonical.js';
import { htmlKey } from '../store/layout.js';
import { documentLabels } from '../generation/document-labels.js';
import { readHeader } from '../markdown/document-header.js';
import { describeMarkdown } from '../markdown/normalize-markdown.js';
import { parseMarkdown } from '../markdown/parse-markdown.js';
import { mdHash, type PublishPlan } from '../store/publish.js';
import { fillCompanyFacts } from '../company-facts/fill-company-facts.js';
import type { CompanyFact } from '../store/company-fact.js';
import type { ConvertedFacts } from './document.js';

/**
 * The version of a document's `md/` projection. The manifest records it with
 * the parts renderer's version, when one renders; a new version of either
 * makes every document's objects again.
 */
export const RENDERER_VERSION = `md-${PUBLISHED_MARKDOWN_VERSION}`;

/**
 * What renders a document's parts (ADR-053), which the publisher passes in:
 * the site's own pipeline lives with the site, not in the sync.
 */
export interface PartsRenderer {
  /** Changes whenever the bytes it renders could. */
  readonly version: string;
  /** The parts object for a document's text. */
  render(input: {
    /** The document's text, as `text/` stores it. */
    readonly markdown: string;
    readonly title: string;
    readonly description?: string | undefined;
    /**
     * The address each permanent link of the document shows, by its path;
     * a permanent link not here stays one.
     */
    readonly links: Readonly<Record<string, string>>;
  }): Promise<Uint8Array>;
}

/**
 * The version of how a document's labels and description are read from its
 * text, by the project's rules. Raise it when the same text and rules would
 * give others.
 */
const LABELS_VERSION = 1;

/**
 * The renderer versions a manifest records, with the project's rules for a
 * header and a title: a change of the rules reads every document again from
 * the text the store holds, and exports none.
 */
export async function rendererVersion(
  parts: PartsRenderer | undefined,
  { header, titles }: ContentHealthConfiguration,
): Promise<string> {
  const labels =
    header === undefined && titles === undefined
      ? []
      : [
          `labels-${LABELS_VERSION}-${(
            await sha256Hex(
              canonicalJson({ header: header ?? null, titles: titles ?? null }),
            )
          ).slice(0, 16)}`,
        ];
  return [
    RENDERER_VERSION,
    ...(parts === undefined ? [] : [`parts-${parts.version}`]),
    ...labels,
  ].join(' ');
}

/** How many texts the step reads from the bucket at once. */
const READS_AT_ONCE = 8;

export interface AssembleInput {
  /** The current manifest; none before the first publish. */
  readonly previous: PublishedManifest | undefined;
  /** The run's plan, as `planFromStore` made it, its holds included. */
  readonly plan: StorePlan;
  /**
   * The documents as Drive listed them, the plan's own `selection` input:
   * not `plan.selection`, where a held document carries the version it was
   * recorded at rather than the one that failed.
   */
  readonly listed: InventorySelection;
  /**
   * The readers each document was last published with in Git, by Drive
   * file ID, for the first publish of a move (ADR-053), which has no
   * `previous`.
   */
  readonly seededReaders?: Readonly<Record<string, Partial<PublishedReaders>>>;
  /** Every document the plan exports, by Drive file ID. */
  readonly converted: ReadonlyMap<string, ConvertedFacts>;
  readonly access: AccessConfiguration | undefined;
  /** The project's rules, which a document's labels are read by (ADR-061). */
  readonly rules: ContentHealthConfiguration;
  readonly driveId: string;
  readonly scanSetup: string | undefined;
  /** A `text/` object's bytes, or `undefined` when the bucket lacks it. */
  readonly readText: (key: string) => Promise<Uint8Array | undefined>;
  /** The renderer of parts; without one, no document has parts. */
  readonly parts?: PartsRenderer | undefined;
  /**
   * How the bucket's `md/` objects differ from the current manifest, as the
   * run's store check found them: by short ID, the stale ones, written again,
   * and the extra ones, deleted.
   */
  readonly bucketMd?: {
    readonly stale: readonly string[];
    readonly extra: readonly string[];
  };
  /**
   * The company facts documents are filled with (ADR-060): the sheet they
   * were read from, their object and the facts by key; none when the
   * project names no sheet or the store holds no facts of it.
   */
  readonly companyFacts?:
    | {
        readonly sheet: string;
        readonly object: string;
        readonly facts: ReadonlyMap<string, CompanyFact>;
      }
    | undefined;
}

export interface AssembledPublish {
  /** Parsed whole, with its store index. */
  readonly manifest: PublishedManifest;
  /** Parsed whole. */
  readonly map: StoreMap;
  readonly md: PublishPlan['md'];
  /** The parts objects this publish rendered, sorted by key. */
  readonly parts: readonly {
    readonly key: string;
    readonly bytes: Uint8Array;
  }[];
  /** Documents whose move waits for a rule, by Drive file ID, sorted. */
  readonly widened: readonly string[];
}

const ascending = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * The fields of a record its conversion decides: every one `ConvertedFacts`
 * names, which the type holds this to.
 */
const CONVERTED_FIELDS = Object.keys({
  title: true,
  description: true,
  googleModifiedTime: true,
  googleCreatedTime: true,
  sourceUrl: true,
  format: true,
  exportMode: true,
  contentHash: true,
  sourceChecksum: true,
  pdfTextVersion: true,
  sheetVersion: true,
  undescribedImages: true,
  croppedImages: true,
  imageVersion: true,
  warnings: true,
  pdf: true,
  sheet: true,
  media: true,
  links: true,
} satisfies Record<Exclude<keyof ConvertedFacts, 'objects'>, true>) as Exclude<
  keyof ConvertedFacts,
  'objects'
>[];

/** The facts a kept document carries over from the current manifest. */
function keptFacts(document: PublishedDocument): ConvertedFacts {
  const facts: Record<string, unknown> = {};
  for (const field of CONVERTED_FIELDS) {
    if (document[field] !== undefined) {
      facts[field] = document[field];
    }
  }
  return {
    ...(facts as Omit<ConvertedFacts, 'objects'>),
    objects: { text: document.objects.text, files: document.objects.files },
  };
}

/**
 * Whether a link shows its target's address (ADR-053): the target's rules
 * are among the linking document's, so whoever reads the one may read the
 * other whatever groups the rules carry, as the rules on a chain narrow its
 * readers; and no move of the target waits. A target under no rule is read
 * by admins alone, so only a document under none shows it.
 */
export function showsAddress(linking: StoreClass, target: StoreClass): boolean {
  if (target.held !== undefined) {
    return false;
  }
  if (target.rules.length === 0) {
    return linking.rules.length === 0;
  }
  const rules = new Set(linking.rules);
  return target.rules.every((rule) => rules.has(rule));
}

/**
 * The address each permanent link of a document shows, by the link rule,
 * over one manifest's documents and classes.
 */
function linkView(
  documents: Readonly<Record<string, PublishedDocument>>,
  classes: Readonly<Record<string, StoreClass>>,
): (document: PublishedDocument) => Record<string, string> {
  const byShortId = new Map(
    Object.values(documents).map((document) => [document.shortId, document]),
  );
  return (document) => {
    const linking = classes[document.class];
    const view: Record<string, string> = {};
    for (const shortId of document.links.permanent) {
      const target = byShortId.get(shortId);
      const targetClass = target && classes[target.class];
      if (
        linking !== undefined &&
        target !== undefined &&
        targetClass !== undefined &&
        showsAddress(linking, targetClass)
      ) {
        view[permanentLinkPath(shortId)] = `/${target.address}/`;
      }
    }
    return view;
  };
}

/**
 * The company facts each document may show (ADR-060): those of the sheet
 * when the document may show a link to the sheet's address; none for the
 * sheet itself, which is published as it is, or while it is not published.
 */
export function factsView(
  companyFacts: AssembleInput['companyFacts'],
  documents: Readonly<Record<string, PublishedDocument>>,
  classes: Readonly<Record<string, StoreClass>>,
): (fileId: string) => ReadonlyMap<string, CompanyFact> | undefined {
  const sheet = companyFacts && documents[companyFacts.sheet];
  const sheetClass = sheet && classes[sheet.class];
  return (fileId) => {
    const linking = classes[documents[fileId]?.class ?? ''];
    return companyFacts !== undefined &&
      sheetClass !== undefined &&
      linking !== undefined &&
      fileId !== companyFacts.sheet &&
      showsAddress(linking, sheetClass)
      ? companyFacts.facts
      : undefined;
  };
}

/** A digest of what `keys` are filled with from `facts`. */
function factsDigest(
  keys: readonly string[],
  facts: ReadonlyMap<string, CompanyFact> | undefined,
): Promise<string> {
  return sha256Hex(
    canonicalJson(
      keys.map((key) => {
        const fact = facts?.get(key);
        return [key, fact?.value ?? null, fact?.type ?? null];
      }),
    ),
  );
}

/** Whether two link views show the same addresses. */
function sameView(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => left[key] === right[key])
  );
}

/**
 * Runs `task` on every item, at most `limit` at a time. After a failure the
 * others take nothing more, and every task in flight ends before it is
 * reported.
 */
async function eachAtMost<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next] as T;
      next += 1;
      try {
        await task(item);
      } catch (error: unknown) {
        failed = true;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) {
    throw failure.reason;
  }
}

/** Assembles what a publish writes. */
export async function assemblePublish(
  input: AssembleInput,
): Promise<AssembledPublish> {
  const { previous, plan, access } = input;
  if (plan.targetedFileId !== undefined) {
    throw new Error('A publish assembles a plan over the whole corpus.');
  }
  const rootFolderId = plan.selection.rootFolderId;
  const rules = new Map<string, AccessRule>(
    (access?.rules ?? []).map((rule) => [rule.folder, rule]),
  );
  const corpus = parseCorpusStructure({
    rootFolderId,
    folders: plan.folders,
    documents: {},
  });

  const classes: Record<string, StoreClass> = {};
  const documents: Record<string, PublishedDocument> = {};
  const widened: string[] = [];
  for (const planned of plan.documents) {
    const { selected } = planned;
    const fileId = selected.item.id;
    if (selected.parentId === null) {
      throw new Error('A planned document has no folder.');
    }
    let facts: ConvertedFacts | undefined;
    if (planned.needsExport) {
      facts = input.converted.get(fileId);
    } else if (planned.existingRecord?.published !== undefined) {
      facts = keptFacts(planned.existingRecord.published);
    }
    if (facts === undefined) {
      throw new Error(
        planned.needsExport
          ? 'A document the plan exports was not converted.'
          : 'A document the plan keeps is not in the manifest.',
      );
    }
    const before = previous?.documents[fileId]?.readers;
    const next = documentReaders(
      selected.parentId,
      before === undefined
        ? input.seededReaders?.[fileId]
        : {
            readers: before.groups,
            chain: before.chain,
            ...(before.held === undefined ? {} : { held: before.held }),
          },
      rules,
      corpus,
    );
    const { published } = next;
    // With access from Drive, Drive decides each document alone (ADR-059):
    // no rule, no held group, and no move waits.
    const fromDrive = access?.source === DRIVE_SOURCE;
    if (access !== undefined && !fromDrive && next.held) {
      widened.push(fileId);
    }
    const storeClass: StoreClass =
      access === undefined
        ? { rules: [] }
        : fromDrive
          ? { rules: [], document: planned.shortId }
          : {
              rules: next.chain.filter((folder) => rules.has(folder)).sort(),
              ...(published.held === undefined || published.readers === '*'
                ? {}
                : { held: [...published.readers].sort() }),
            };
    const id = await classId(storeClass);
    classes[id] = storeClass;
    const { objects, ...converted } = facts;
    documents[fileId] = {
      shortId: planned.shortId,
      address: planned.stableSlug,
      googleParentId: selected.parentId,
      googleName: selected.item.name,
      order: parseOrderedLabel(documentName(selected.item)).order,
      ...converted,
      readers:
        access === undefined
          ? { groups: '*', chain: [...next.chain] }
          : fromDrive
            ? // Drive is the boundary, so a later publish under rules judges
              // no move by this history: every member, from this place.
              { groups: '*', chain: [...next.chain] }
            : {
                groups:
                  published.readers === '*'
                    ? '*'
                    : [...published.readers].sort(),
                chain: [...published.chain],
                ...(published.held === undefined
                  ? {}
                  : {
                      held: {
                        chain: [...published.held.chain],
                        rules: published.held.rules,
                      },
                    }),
              },
      class: id,
      folderPath: selected.path
        .slice(1, -1)
        .map((segment) => parseOrderedLabel(segment).label),
      // The projection's hash, its length and the parts are filled in below.
      objects: { ...objects, md: '', characters: 0 },
    };
  }

  const folders: Record<string, PublishedFolder> = {};
  for (const [id, folder] of Object.entries(plan.folders)) {
    folders[id] = {
      googleParentId: folder.googleParentId,
      googleName: folder.googleName,
      label: folder.displayLabel,
      order: folder.sortOrder,
      ...(folder.stableSlug === undefined
        ? {}
        : { address: folder.stableSlug }),
      ...(folder.shortId === undefined ? {} : { shortId: folder.shortId }),
    };
  }

  const renderer = await rendererVersion(input.parts, input.rules);
  const { md, parts } = await renderDocuments(
    input,
    renderer,
    documents,
    classes,
  );
  // The facts are the published sheet's: none while it is not published.
  const companyFacts =
    input.companyFacts && documents[input.companyFacts.sheet]
      ? { sheet: input.companyFacts.sheet, object: input.companyFacts.object }
      : undefined;

  const manifest = parsePublishedManifest({
    schemaVersion: STORE_MANIFEST_SCHEMA_VERSION,
    versions: {
      converter: CONVERTER_VERSION,
      normalizer: NORMALIZER_VERSION,
      renderer,
    },
    driveId: input.driveId,
    rootFolderId,
    documents,
    folders,
    redirects: plan.redirects,
    held:
      heldRecords({
        recorded: previous?.held,
        selection: input.listed,
        held: plan.held,
        targetedFileId: undefined,
        scanSetup: input.scanSetup,
      }) ?? {},
    classes,
    ...(companyFacts ? { companyFacts } : {}),
    store: storeIndexOfDocuments(documents, companyFacts?.object),
  });
  return {
    manifest,
    map: parseStoreMap(mapOfManifest(manifest)),
    md,
    parts,
    widened: widened.sort(ascending),
  };
}

/**
 * Fills in each document's `md/` hash, parts, description and labels, and
 * returns the objects to write and the short IDs whose `md/` objects go.
 */
async function renderDocuments(
  input: AssembleInput,
  version: string,
  documents: Record<string, PublishedDocument>,
  classes: Readonly<Record<string, StoreClass>>,
): Promise<Pick<AssembledPublish, 'md' | 'parts'>> {
  const { previous, plan, parts: renderer } = input;
  const current = Object.values(documents);
  const stableSlugs = new Set(current.map((document) => document.address));
  const viewNow = linkView(documents, classes);
  const before = previous
    ? {
        slugs: new Set(
          Object.values(previous.documents).map((document) => document.address),
        ),
        view: linkView(previous.documents, previous.classes),
      }
    : undefined;
  const exported = new Set(
    plan.documents
      .filter((planned) => planned.needsExport)
      .map((planned) => planned.selected.item.id),
  );
  const renderAll = previous?.versions.renderer !== version;
  const staleInBucket = new Set(input.bucketMd?.stale ?? []);
  const factsOf = factsView(input.companyFacts, documents, classes);
  // A document renders again when what its references show changes.
  const factsChanged = new Set<string>();
  for (const fileId of Object.keys(documents)) {
    const used = previous?.documents[fileId]?.objects.companyFacts;
    if (
      used !== undefined &&
      used.digest !== (await factsDigest(used.keys, factsOf(fileId)))
    ) {
      factsChanged.add(fileId);
    }
  }

  const stale = Object.entries(documents).filter(([fileId, document]) => {
    const was = previous?.documents[fileId];
    if (
      factsChanged.has(fileId) ||
      renderAll ||
      before === undefined ||
      was === undefined ||
      exported.has(fileId) ||
      staleInBucket.has(document.shortId) ||
      (renderer !== undefined && was.objects.parts === undefined)
    ) {
      return true;
    }
    return (
      was.objects.text !== document.objects.text ||
      was.title !== document.title ||
      was.description !== document.description ||
      was.class !== document.class ||
      was.shortId !== document.shortId ||
      !sameView(before.view(was), viewNow(document)) ||
      document.links.addresses.some(
        (address) => before.slugs.has(address) !== stableSlugs.has(address),
      )
    );
  });
  const rendered = new Set(stale.map(([fileId]) => fileId));
  for (const [fileId, document] of Object.entries(documents)) {
    if (!rendered.has(fileId)) {
      const was = previous?.documents[fileId];
      documents[fileId] = {
        ...document,
        ...(was?.labels === undefined ? {} : { labels: was.labels }),
        objects: {
          ...document.objects,
          md: was?.objects.md ?? '',
          characters: was?.objects.characters ?? 0,
          ...(renderer === undefined || was?.objects.parts === undefined
            ? {}
            : { parts: was.objects.parts }),
          ...(was?.objects.companyFacts === undefined
            ? {}
            : { companyFacts: was.objects.companyFacts }),
        },
      };
    }
  }

  const previousMd = previous?.store.md ?? {};
  const put: PublishPlan['md']['put'][number][] = [];
  const parts: { key: string; bytes: Uint8Array }[] = [];
  await eachAtMost(stale, READS_AT_ONCE, async ([fileId, document]) => {
    const bytes = await input.readText(document.objects.text);
    if (bytes === undefined) {
      throw new Error("A document's text is not in the bucket.");
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const links = viewNow(document);
    const facts = factsOf(fileId);
    const filled = fillCompanyFacts(text, facts);
    const page = fillCompanyFacts(text, facts, 'page').markdown;
    const keys = [...new Set(filled.references.map(({ key }) => key))].sort(
      ascending,
    );
    /*
     * A Google Doc says these of itself: its description is a paragraph of
     * its text, with the values its references show, and its header is
     * lines of it. No other format's text is its editor's.
     */
    const tree =
      document.format === 'google-doc' ? parseMarkdown(page) : undefined;
    const fields = input.rules.header?.fields ?? [];
    const description = tree
      ? describeMarkdown(tree, fields)
      : document.description;
    const labels = documentLabels(
      {
        title: document.title,
        ...(tree && fields.length > 0
          ? { header: readHeader(tree, fields) }
          : {}),
      },
      input.rules,
    );
    const markdown = publishedMarkdownBody({
      title: document.title,
      ownershipHeader: '',
      body: filled.markdown,
      stableSlugs,
      permanentLinks: links,
    });
    const projection = new TextEncoder().encode(markdown);
    const hash = await mdHash(projection, {
      class: document.class,
      title: document.title,
      shortId: document.shortId,
    });
    let partsKey: string | undefined;
    if (renderer !== undefined) {
      const rendered = await renderer.render({
        markdown: page,
        title: document.title,
        description,
        links,
      });
      partsKey = htmlKey(document.shortId, await sha256Hex(rendered));
      parts.push({ key: partsKey, bytes: rendered });
    }
    // Not the description its conversion gave, which knows no header.
    const kept = { ...document };
    delete kept.description;
    documents[fileId] = {
      ...kept,
      ...(description === undefined ? {} : { description }),
      ...(labels === undefined ? {} : { labels }),
      objects: {
        ...document.objects,
        md: hash,
        characters: markdown.length,
        ...(partsKey === undefined ? {} : { parts: partsKey }),
        ...(keys.length === 0
          ? {}
          : {
              companyFacts: { keys, digest: await factsDigest(keys, facts) },
            }),
      },
    };
    if (
      previousMd[document.shortId] !== hash ||
      staleInBucket.has(document.shortId)
    ) {
      put.push({
        bytes: projection,
        metadata: {
          class: document.class,
          title: document.title,
          short_id: document.shortId,
          hash,
        },
      });
    }
  });
  put.sort((left, right) =>
    ascending(left.metadata.short_id, right.metadata.short_id),
  );
  parts.sort((left, right) => ascending(left.key, right.key));
  const kept = new Set(Object.values(documents).map((d) => d.shortId));
  return {
    md: {
      put,
      delete: [
        ...new Set([
          ...Object.keys(previousMd),
          ...(input.bucketMd?.extra ?? []),
        ]),
      ]
        .filter((shortId) => !kept.has(shortId))
        .sort(ascending),
    },
    parts,
  };
}
