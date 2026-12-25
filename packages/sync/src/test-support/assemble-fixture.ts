/**
 * Publishes in a loop for the assembly tests: each run plans over the store's
 * manifest, "converts" every document the plan exports into a synthetic text
 * that links to other documents, and assembles. The texts live in an
 * in-memory bucket, which counts what the assembly reads.
 */
import type {
  AccessConfiguration,
  ContentHealthConfiguration,
} from '@ctcstack/ctcdocs-core';

import type { HeldDocument } from '../generation/unpublished.js';
import type { DriveItem } from '../google/drive-types.js';
import { documentLinks } from '../links/document-links.js';
import { CONVERTER_VERSION, NORMALIZER_VERSION } from '../manifest.js';
import { planFromStore, type StorePlan } from '../planning/store-plan.js';
import {
  assemblePublish,
  type AssembledPublish,
  type AssembleInput,
  type PartsRenderer,
  RENDERER_VERSION,
} from '../publisher/assemble.js';
import type { ConvertedFacts } from '../publisher/document.js';
import { sha256Hex } from '../store/canonical.js';
import { textKey } from '../store/layout.js';
import type { PublishedManifest } from '../store/manifest.js';
import { common } from './store-plan-fixture.js';

const SITE = 'https://docs.example.com';

/** Every group a rule names here, so checks see the same configuration. */
export const ACCESS: AccessConfiguration = {
  admins: ['admins@example.com'],
  rules: [
    { folder: 'guides', label: '01 - Guides', readers: ['*'] },
    { folder: 'team', label: 'Team', readers: ['team@example.com'] },
  ],
};

export const EMPTY: PublishedManifest = {
  schemaVersion: 1,
  versions: {
    converter: CONVERTER_VERSION,
    normalizer: NORMALIZER_VERSION,
    renderer: RENDERER_VERSION,
  },
  driveId: 'drive',
  rootFolderId: 'root',
  documents: {},
  folders: {},
  redirects: {},
  held: {},
  classes: {},
  store: { objects: [], md: {} },
};

/**
 * A document's text: a line naming it, then a permanent link to each
 * document `links` names that the run publishes, and a link to an address
 * nothing has.
 */
function textOf(
  fileId: string,
  plan: StorePlan,
  links: Readonly<Record<string, readonly string[]>>,
): string {
  const lines = [`Text of ${fileId}.`, ''];
  for (const target of links[fileId] ?? []) {
    const shortId = plan.shortIds.get(target);
    if (shortId !== undefined) {
      lines.push(`See [${target}](/d/${shortId}/).`, '');
    }
  }
  lines.push('See [nothing](/missing/page/).', '');
  return lines.join('\n');
}

export interface RunInput {
  readonly previous: PublishedManifest;
  readonly items: readonly DriveItem[];
  readonly access?: AccessConfiguration | undefined;
  /** For each document, the documents its text links to. */
  readonly links?: Readonly<Record<string, readonly string[]>>;
  readonly heldBefore?: ReadonlyMap<string, HeldDocument>;
  /** Drop a document's conversion, as a broken step would. */
  readonly lose?: string;
  readonly parts?: PartsRenderer;
  /** The md/ objects the bucket check found stale or extra. */
  readonly bucketMd?: { stale: string[]; extra: string[] };
  /** A line added to each document's text. */
  readonly line?: string;
  /** What each document's text opens with, by Drive file ID. */
  readonly openings?: Readonly<Record<string, string>>;
  readonly rules?: ContentHealthConfiguration;
  readonly companyFacts?: AssembleInput['companyFacts'];
}

/** What `RENDERED` was given, which its parts are the JSON of. */
export interface RenderedInput {
  readonly markdown: string;
  readonly title: string;
  readonly description?: string;
  readonly links: Readonly<Record<string, string>>;
}

/** A renderer whose parts are the JSON of what it was given. */
export const RENDERED: PartsRenderer = {
  version: 'test-1',
  render: (input) =>
    Promise.resolve(new TextEncoder().encode(JSON.stringify(input))),
};

export interface Run {
  readonly plan: StorePlan;
  readonly assembled: AssembledPublish;
  /** The texts the assembly read, in key order. */
  readonly read: readonly string[];
  readonly bucket: Map<string, Uint8Array>;
}

/** One publish over `bucket`, which it adds the run's texts to. */
export async function publishRun(
  input: RunInput,
  bucket: Map<string, Uint8Array> = new Map(),
): Promise<Run> {
  const access = 'access' in input ? input.access : ACCESS;
  const plan = planFromStore({
    ...common(input.items),
    heldBefore: input.heldBefore ?? new Map(),
    manifest: input.previous,
    missing: [],
  });
  const converted = new Map<string, ConvertedFacts>();
  for (const planned of plan.documents) {
    if (!planned.needsExport || planned.selected.item.id === input.lose) {
      continue;
    }
    const { item } = planned.selected;
    const body = `${input.openings?.[item.id] ?? ''}${textOf(item.id, plan, input.links ?? {})}${input.line ?? ''}`;
    const bytes = new TextEncoder().encode(body);
    const key = textKey(await sha256Hex(bytes));
    bucket.set(key, bytes);
    const permanent = new Set<string>();
    const addresses = new Set<string>();
    for (const link of documentLinks(body, [SITE])) {
      if (link.kind === 'permanent') {
        permanent.add(link.shortId);
      } else if (link.kind === 'address') {
        addresses.add(link.path);
      }
    }
    converted.set(item.id, {
      title: item.name,
      // The assembly reads a Google Doc's description from its text itself.
      description: 'What its conversion found.',
      googleModifiedTime: item.modifiedTime,
      googleCreatedTime: item.createdTime,
      sourceUrl: `https://docs.google.com/document/d/${item.id}/edit`,
      format: 'google-doc',
      exportMode: 'markdown',
      contentHash: `sha256:${await sha256Hex(bytes)}`,
      warnings: [],
      links: {
        permanent: [...permanent].sort(),
        google: [],
        addresses: [...addresses].sort(),
      },
      objects: { text: key, files: [] },
    });
  }
  const read: string[] = [];
  const assembled = await assemblePublish({
    previous: input.previous,
    plan,
    listed: common(input.items).selection,
    converted,
    access,
    rules: input.rules ?? { bankAccounts: false },
    driveId: 'drive',
    scanSetup: undefined,
    readText: (key) => {
      read.push(key);
      return Promise.resolve(bucket.get(key));
    },
    parts: input.parts,
    ...(input.bucketMd ? { bucketMd: input.bucketMd } : {}),
    companyFacts: input.companyFacts,
  });
  return { plan, assembled, read: read.sort(), bucket };
}
