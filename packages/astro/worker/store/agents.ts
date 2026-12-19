/**
 * A store project's documents for the MCP server (ADR-041, ADR-053): the
 * view's list of them, with their text read from the content bucket the
 * publisher writes, where AI Search indexes it as `md/<short ID>.md`.
 *
 * Nothing is copied: the object the gate serves at a document's
 * `index.md` is the one an assistant reads and the index holds. It is read
 * only while its hash is the one the map gives the document, as the gate
 * serves it, so an object that lags the map hides a document, never opens
 * one. Web-standard only.
 */
import {
  factsKey,
  mdKey,
  parseCompanyFacts,
  sha256Hex,
  shortIdOfMdKey,
  type StoredCompanyFacts,
} from '@ctcstack/ctcdocs-sync/store';

import { sortedClasses, type DocumentCatalog } from '../agents/documents.js';
import type { ContentReader } from './state.js';
import type { StoreView } from './view.js';

/**
 * The facts in the object `key` names, while its bytes have the hash it is
 * named by; `undefined` for one missing, changed or unreadable.
 */
async function readFacts(
  content: ContentReader,
  key: string,
): Promise<StoredCompanyFacts | undefined> {
  const object = await content.read(key);
  if (object === undefined || object === 'unchanged') {
    return undefined;
  }
  const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
  if (factsKey(await sha256Hex(bytes)) !== key) {
    return undefined;
  }
  try {
    return parseCompanyFacts(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return undefined;
  }
}

/** The catalogs of each content reader, one per view. */
const catalogs = new WeakMap<
  ContentReader,
  WeakMap<StoreView, DocumentCatalog>
>();

export function storeCatalog(
  view: StoreView,
  content: ContentReader,
): DocumentCatalog {
  let ofContent = catalogs.get(content);
  if (ofContent === undefined) {
    ofContent = new WeakMap();
    catalogs.set(content, ofContent);
  }
  let catalog = ofContent.get(view);
  if (catalog === undefined) {
    const facts = view.companyFacts;
    let stored: StoredCompanyFacts | undefined;
    catalog = {
      documents: view.agents,
      indexClasses: sortedClasses(
        [...view.agents.values()].map((document) => document.indexClass),
      ),
      // Only the key the publisher writes for a short ID.
      idOf: shortIdOfMdKey,
      async text(document) {
        const object = await content.read(mdKey(document.id));
        if (object === undefined || object === 'unchanged') {
          return undefined;
        }
        if (object.metadata.hash !== document.hash) {
          void object.body.cancel();
          return undefined;
        }
        return new Response(object.body).text();
      },
      ...(facts === undefined
        ? {}
        : {
            companyFacts: {
              sheet: facts.sheet,
              // The object is named by its bytes: one good read holds.
              read: async () =>
                (stored ??= await readFacts(content, facts.object)),
            },
          }),
    };
    ofContent.set(view, catalog);
  }
  return catalog;
}
