/**
 * Where everything sits in a deployment's content bucket (ADR-053).
 *
 * The prefixes are a compile-time constant, as the generated-path allowlist
 * is: nothing configures them, and a key outside them is refused before it
 * is written or read. Web-standard only.
 */

/** Every prefix the store writes under, and nothing else. */
export const STORE_PREFIXES = Object.freeze([
  'text/',
  'md/',
  'html/',
  'files/',
  'facts/',
  'state/',
  'runs/',
  'reports/',
] as const);

/** The pointer to the current and the previous manifest and map. */
export const POINTER_KEY = 'state/current.json';

/**
 * The Git manifest a project's move seeds the store from (ADR-053): read by
 * a publish only while the bucket has no pointer.
 */
export const SEED_KEY = 'state/seed.json';

/** A SHA-256 in lowercase hexadecimal, as every hashed name holds it. */
export const HASH = /^[0-9a-f]{64}$/u;
/** A document's short ID (ADR-022). */
export const SHORT_ID = /^[0-9a-z]{1,32}$/u;
const FILE_ID = /^[\w-]{1,128}$/u;
const EXTENSION = /^[0-9a-z]{1,10}$/u;
const NAME = /^[\w-][\w.-]{0,127}$/u;

/**
 * The patterns a key must match, one per prefix. Each part is checked, so no
 * key can climb out of its prefix or hold a character a path would read.
 */
const KEY_PATTERNS: readonly RegExp[] = [
  /^text\/[0-9a-f]{64}\.md$/u,
  /^md\/[0-9a-z]{1,32}\.md$/u,
  /^html\/[0-9a-z]{1,32}\/[0-9a-f]{64}\.html$/u,
  /^files\/[\w-]{1,128}\/[0-9a-f]{64}\.[0-9a-z]{1,10}$/u,
  /^facts\/[0-9a-f]{64}\.json$/u,
  /^state\/(?:current|seed|(?:manifest|map)-[0-9a-f]{64})\.json$/u,
  /^runs\/[\w-]{1,64}\/[\w-][\w.-]{0,127}$/u,
  /^reports\/[\w-][\w.-]{0,127}$/u,
];

export class StoreKeyError extends Error {
  override readonly name = 'StoreKeyError';
}

/** Whether `key` is one the store may write or read. */
export function isStoreKey(key: string): boolean {
  return KEY_PATTERNS.some((pattern) => pattern.test(key));
}

/** `key`, or a `StoreKeyError` if the store may not hold it. */
export function checkedStoreKey(key: string): string {
  if (!isStoreKey(key)) {
    throw new StoreKeyError('A key is outside the store layout.');
  }
  return key;
}

function part(value: string, pattern: RegExp, what: string): string {
  if (!pattern.test(value)) {
    throw new StoreKeyError(`A ${what} is not valid in a store key.`);
  }
  return value;
}

/** A document's own Markdown, by the hash of its bytes. */
export const textKey = (hash: string) => `text/${part(hash, HASH, 'hash')}.md`;

/** A document's Markdown projection for agents, by its short ID. */
export const mdKey = (shortId: string) =>
  `md/${part(shortId, SHORT_ID, 'short ID')}.md`;

/** A document's rendered parts. */
export const htmlKey = (shortId: string, hash: string) =>
  `html/${part(shortId, SHORT_ID, 'short ID')}/${part(hash, HASH, 'hash')}.html`;

/** An image or file of a document, by its Drive file ID and its hash. */
export const fileKey = (fileId: string, hash: string, extension: string) =>
  `files/${part(fileId, FILE_ID, 'file ID')}/${part(hash, HASH, 'hash')}.${part(extension, EXTENSION, 'file extension')}`;

/** The project's company facts (ADR-060), by the hash of their bytes. */
export const factsKey = (hash: string) =>
  `facts/${part(hash, HASH, 'hash')}.json`;

/** A manifest, by the hash of its bytes. */
export const manifestKey = (hash: string) =>
  `state/manifest-${part(hash, HASH, 'hash')}.json`;

/** An access map, by the hash of its bytes. */
export const mapKey = (hash: string) =>
  `state/map-${part(hash, HASH, 'hash')}.json`;

/** A working file of one run. */
/** The prefix of every file a run keeps. */
export const runPrefix = (runId: string) =>
  `runs/${part(runId, /^[\w-]{1,64}$/u, 'run ID')}/`;

export const runKey = (runId: string, name: string) =>
  `${runPrefix(runId)}${part(name, NAME, 'name')}`;

/** A report content health reads. */
export const reportKey = (name: string) =>
  `reports/${part(name, NAME, 'report name')}`;

/**
 * The prefixes of content objects, each named by its bytes' hash and kept
 * while a state the pointer knows names it.
 */
export const CONTENT_PREFIXES = Object.freeze([
  'text/',
  'html/',
  'files/',
  'facts/',
] as const);

/** A content object's key, whose name is its bytes' hash. */
const CONTENT_KEY =
  /^(?:text|html|files|facts)\/(?:.*\/)?([0-9a-f]{64})\.[0-9a-z]+$/u;

/** A manifest's key and a map's key. */
export const MANIFEST_KEY = /^state\/manifest-[0-9a-f]{64}\.json$/u;
export const MAP_KEY = /^state\/map-[0-9a-f]{64}\.json$/u;

/** The hash a content key is named by, or `undefined` for any other key. */
export function hashOfContentKey(key: string): string | undefined {
  return isStoreKey(key) ? CONTENT_KEY.exec(key)?.[1] : undefined;
}

/** The short ID an `md/` key names, or `undefined` for any other key. */
export function shortIdOfMdKey(key: string): string | undefined {
  const match = /^md\/([0-9a-z]{1,32})\.md$/u.exec(key);
  return match?.[1];
}
