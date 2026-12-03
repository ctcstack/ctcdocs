/**
 * The publish's assembly step (ADR-053): the manifest, the map and the
 * `md/` objects a publish writes, from its plan and the documents it
 * converted.
 *
 * - A document the plan exports takes the facts its conversion returned; one
 *   it keeps takes the facts the current manifest holds, and its rendered
 *   parts. Either way its place comes from the plan.
 * - Readers follow the rules the sync records them by (`documentReaders`),
 *   so a move that would widen them waits for a rule in either pipeline. A
 *   class names the rules on the document's chain and, while a move waits,
 *   the groups it had.
 * - An `md/` object is projected again only when its text, title, class or
 *   short ID changed, when a document it links to has another address, or
 *   when the projection did. Every other document keeps the object it has,
 *   and its text is not read.
 *
 * It decides nothing about access on its own: the check step reads what it
 * returns apart from this code before anything is written. Nothing here
 * writes the bucket.
 */
import {
  type AccessConfiguration,
  type AccessRule,
  parseCorpusStructure,
  permanentLinkPath,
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
import { mdHash, type PublishPlan } from '../store/publish.js';
import type { ConvertedFacts } from './document.js';

/**
 * What renders a document's text: for now its `md/` projection alone; the
 * renderer of its parts joins it in slice 4. A new version projects every
 * document again.
 */
export const RENDERER_VERSION = `md-${PUBLISHED_MARKDOWN_VERSION}`;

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
  /** Every document the plan exports, by Drive file ID. */
  readonly converted: ReadonlyMap<string, ConvertedFacts>;
  readonly access: AccessConfiguration | undefined;
  readonly driveId: string;
  readonly scanSetup: string | undefined;
  /** A `text/` object's bytes, or `undefined` when the bucket lacks it. */
  readonly readText: (key: string) => Promise<Uint8Array | undefined>;
  /**
   * How the bucket's `md/` objects differ from the current manifest, as the
   * run's store check found them: by short ID, the stale ones, written again,
   * and the extra ones, deleted.
   */
  readonly bucketMd?: {
    readonly stale: readonly string[];
    readonly extra: readonly string[];
  };
}

export interface AssembledPublish {
  /** Parsed whole, with its store index. */
  readonly manifest: PublishedManifest;
  /** Parsed whole. */
  readonly map: StoreMap;
  readonly md: PublishPlan['md'];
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

/** The parts a kept document keeps; one the plan exports is rendered anew. */
function keptParts(document: PublishedDocument | undefined): {
  parts?: string;
} {
  return document?.objects.parts === undefined
    ? {}
    : { parts: document.objects.parts };
}

/** Each permanent link a manifest's documents and section pages answer. */
function permanentLinks(
  documents: Iterable<{ shortId: string; address: string }>,
  folders: Iterable<PublishedFolder>,
): Record<string, string> {
  const links: Record<string, string> = {};
  for (const { shortId, address } of documents) {
    links[permanentLinkPath(shortId)] = `/${address}/`;
  }
  for (const { shortId, address } of folders) {
    if (shortId !== undefined && address !== undefined) {
      links[permanentLinkPath(shortId)] = `/${address}/`;
    }
  }
  return links;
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
    } else if (planned.existingRecord !== undefined) {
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
        ? undefined
        : {
            readers: before.groups,
            chain: before.chain,
            ...(before.held === undefined ? {} : { held: before.held }),
          },
      rules,
      corpus,
    );
    const { published } = next;
    if (access !== undefined && next.held) {
      widened.push(fileId);
    }
    const storeClass: StoreClass =
      access === undefined
        ? { rules: [] }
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
          : {
              groups:
                published.readers === '*' ? '*' : [...published.readers].sort(),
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
      // The projection's hash is filled in below.
      objects: {
        ...objects,
        md: '',
        ...(planned.needsExport
          ? {}
          : keptParts(planned.existingRecord?.published)),
      },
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

  const md = await projectMd(input, documents, folders);

  const manifest = parsePublishedManifest({
    schemaVersion: STORE_MANIFEST_SCHEMA_VERSION,
    versions: {
      converter: CONVERTER_VERSION,
      normalizer: NORMALIZER_VERSION,
      renderer: RENDERER_VERSION,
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
    store: storeIndexOfDocuments(documents),
  });
  return {
    manifest,
    map: parseStoreMap(mapOfManifest(manifest)),
    md,
    widened: widened.sort(ascending),
  };
}

/**
 * Fills in each document's `md/` hash, and returns the objects to write and
 * the short IDs whose objects go.
 */
async function projectMd(
  input: AssembleInput,
  documents: Record<string, PublishedDocument>,
  folders: Readonly<Record<string, PublishedFolder>>,
): Promise<PublishPlan['md']> {
  const { previous, plan } = input;
  const current = Object.values(documents);
  const stableSlugs = new Set(current.map((document) => document.address));
  const links = permanentLinks(current, Object.values(folders));
  const before = previous
    ? {
        slugs: new Set(
          Object.values(previous.documents).map((document) => document.address),
        ),
        links: permanentLinks(
          Object.values(previous.documents),
          Object.values(previous.folders),
        ),
      }
    : undefined;
  const exported = new Set(
    plan.documents
      .filter((planned) => planned.needsExport)
      .map((planned) => planned.selected.item.id),
  );
  const reprojectAll = previous?.versions.renderer !== RENDERER_VERSION;
  const staleInBucket = new Set(input.bucketMd?.stale ?? []);

  const stale = Object.entries(documents).filter(([fileId, document]) => {
    const was = previous?.documents[fileId];
    if (
      reprojectAll ||
      before === undefined ||
      was === undefined ||
      exported.has(fileId) ||
      staleInBucket.has(document.shortId)
    ) {
      return true;
    }
    return (
      was.objects.text !== document.objects.text ||
      was.title !== document.title ||
      was.class !== document.class ||
      was.shortId !== document.shortId ||
      document.links.permanent.some((shortId) => {
        const path = permanentLinkPath(shortId);
        return before.links[path] !== links[path];
      }) ||
      document.links.addresses.some(
        (address) => before.slugs.has(address) !== stableSlugs.has(address),
      )
    );
  });
  const projected = new Set(stale.map(([fileId]) => fileId));
  for (const [fileId, document] of Object.entries(documents)) {
    if (!projected.has(fileId)) {
      const was = previous?.documents[fileId];
      documents[fileId] = {
        ...document,
        objects: { ...document.objects, md: was?.objects.md ?? '' },
      };
    }
  }

  const previousMd = previous?.store.md ?? {};
  const put: PublishPlan['md']['put'][number][] = [];
  await eachAtMost(stale, READS_AT_ONCE, async ([fileId, document]) => {
    const bytes = await input.readText(document.objects.text);
    if (bytes === undefined) {
      throw new Error("A document's text is not in the bucket.");
    }
    const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const text = new TextEncoder().encode(
      publishedMarkdownBody({
        title: document.title,
        ownershipHeader: '',
        body,
        stableSlugs,
        permanentLinks: links,
      }),
    );
    const hash = await mdHash(text, {
      class: document.class,
      title: document.title,
      shortId: document.shortId,
    });
    documents[fileId] = {
      ...document,
      objects: { ...document.objects, md: hash },
    };
    if (
      previousMd[document.shortId] !== hash ||
      staleInBucket.has(document.shortId)
    ) {
      put.push({
        bytes: text,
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
  const kept = new Set(Object.values(documents).map((d) => d.shortId));
  return {
    put,
    delete: [
      ...new Set([
        ...Object.keys(previousMd),
        ...(input.bucketMd?.extra ?? []),
      ]),
    ]
      .filter((shortId) => !kept.has(shortId))
      .sort(ascending),
  };
}
