/**
 * One document published into the store from in-memory Drive answers, for
 * the tests that run it in Node and in `workerd` and compare the two. A case
 * is plain JSON, its bytes in base64, so a test can send it to a Worker.
 */
import { permanentLinkPath } from '@ctcstack/ctcdocs-core';

import type { DriveItem } from '../google/drive-types.js';
import { storeDocument, type StoredPrevious } from '../publisher/document.js';
import type { PublishedDocument } from '../store/manifest.js';

export interface StoreCase {
  item: DriveItem;
  title: string;
  /** What each Drive call answers, by the call, in base64. */
  exports: {
    markdown?: string;
    htmlZip?: string;
    xlsx?: string;
    download?: string;
  };
  /** Whether the Docs API reports images, which sends a Doc to its HTML export. */
  images?: boolean;
  previous?: {
    document: PublishedDocument;
    /** The objects the bucket holds, by key, in base64. */
    objects: Record<string, string>;
  };
}

export const SITE_ORIGIN = 'https://docs.example.com';

/** Every published item another document could link to, by Drive ID. */
const SHORT_IDS: ReadonlyMap<string, string> = new Map([
  ['doc-linked', 'a1b2c3'],
]);

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

const unavailable = (call: string) => () =>
  Promise.reject(new Error(`The case does not answer ${call}.`));

/** Publishes the case's document, and what Drive was asked for. */
export async function runStoreCase(input: StoreCase) {
  const calls: string[] = [];
  const answer = (call: keyof StoreCase['exports']) => {
    const value = input.exports[call];
    return value === undefined
      ? unavailable(call)
      : () => {
          calls.push(call);
          return Promise.resolve(fromBase64(value));
        };
  };
  const previous: StoredPrevious | undefined = input.previous && {
    document: input.previous.document,
    read: (key) => {
      const value = input.previous?.objects[key];
      return Promise.resolve(
        value === undefined ? undefined : fromBase64(value),
      );
    },
  };
  const stored = await storeDocument(
    {
      item: input.item,
      title: input.title,
      linkTargets: {
        shortIds: SHORT_IDS,
        addressOwners: new Map(),
        siteOrigins: [SITE_ORIGIN],
      },
      publishedPermanentLinks: new Set([permanentLinkPath('a1b2c3')]),
      previous,
      siteOrigins: [SITE_ORIGIN],
    },
    {
      exporter: {
        exportMarkdown: answer('markdown'),
        exportHtmlZip: answer('htmlZip'),
        exportXlsx: answer('xlsx'),
      },
      inspector: {
        inspectDocument: () =>
          Promise.resolve({
            hasEmbeddedDrawings: false,
            hasImages: input.images === true,
            inlineObjectCount: 0,
            positionedObjectCount: 0,
            tabCount: 1,
          }),
      },
      downloader: { downloadFile: answer('download') },
    },
  );
  return {
    calls,
    text: {
      key: stored.text.key,
      body: new TextDecoder().decode(stored.text.bytes),
    },
    files: stored.files.map((file) => ({
      key: file.key,
      contentType: file.contentType,
      bytes: toBase64(file.bytes),
    })),
    facts: stored.facts,
    titleFacts: stored.titleFacts,
    removedTitleHeading: stored.removedTitleHeading,
  };
}
