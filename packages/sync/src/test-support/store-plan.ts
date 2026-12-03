/**
 * Synthetic publish plans for the store's tests: each document has its own
 * text, a projection, rendered parts and, if asked, one file, all named as
 * the store names them.
 */
import type { StoreBucket } from '../store/bucket.js';
import { sha256Hex } from '../store/canonical.js';
import { fileKey, htmlKey, textKey } from '../store/layout.js';
import { mdHash, type PublishPlan } from '../store/publish.js';
import { readPointer } from '../store/state.js';

export interface SyntheticDocument {
  shortId: string;
  text: string;
  title?: string;
  class?: string;
  file?: string;
}

const encode = (text: string) => new TextEncoder().encode(text);

/** A plan whose objects hold their bytes, as the tests read them. */
export type SyntheticPlan = PublishPlan & {
  objects: { key: string; bytes: Uint8Array }[];
};

/** A plan that publishes `documents` and keeps nothing else. */
export async function planFor(
  bucket: StoreBucket,
  documents: readonly SyntheticDocument[],
  { remove = [] as readonly string[] } = {},
): Promise<SyntheticPlan> {
  const objects: { key: string; bytes: Uint8Array }[] = [];
  const md: PublishPlan['md']['put'][number][] = [];
  const index: { objects: string[]; md: Record<string, string> } = {
    objects: [],
    md: {},
  };
  for (const document of documents) {
    const text = encode(document.text);
    const parts = encode(`<p>${document.text}</p>`);
    const projection = encode(
      `# ${document.title ?? document.shortId}\n\n${document.text}\n`,
    );
    const facts = {
      class: document.class ?? 'members',
      title: document.title ?? document.shortId,
      shortId: document.shortId,
    };
    const hash = await mdHash(projection, facts);
    const keys = [
      { key: textKey(await sha256Hex(text)), bytes: text },
      { key: htmlKey(document.shortId, await sha256Hex(parts)), bytes: parts },
    ];
    if (document.file !== undefined) {
      const file = encode(document.file);
      keys.push({
        key: fileKey(`f-${document.shortId}`, await sha256Hex(file), 'png'),
        bytes: file,
      });
    }
    objects.push(...keys);
    index.objects.push(...keys.map(({ key }) => key));
    index.md[document.shortId] = hash;
    md.push({
      bytes: projection,
      metadata: {
        class: facts.class,
        title: facts.title,
        short_id: facts.shortId,
        hash,
      },
    });
  }
  index.objects.sort();
  return {
    objects,
    md: { put: md, delete: remove },
    manifest: {
      schemaVersion: 1,
      documents: documents.map(({ shortId }) => shortId).sort(),
      store: index,
    },
    map: { schemaVersion: 1, documents: Object.keys(index.md).sort() },
    from: await readPointer(bucket),
  };
}
