/**
 * The readers one document is published with (ADR-039), from its place and
 * the readers it was last published with. The sync and the publisher both
 * record them through this, so a move waits for a rule in either pipeline
 * alike.
 */
import {
  type AccessRule,
  chainReaders,
  chainRules,
  type CorpusStructure,
  folderChain,
  nextPublishedReaders,
  type PublishedReaders,
} from '@ctcstack/ctcdocs-core';

export interface DocumentReaders {
  /** What the next run judges a move by; `held` while a move waits. */
  readonly published: PublishedReaders;
  /** Whether a move that would widen its readers waits for a rule. */
  readonly held: boolean;
  /** Its folder chain now, from its folder up to the root. */
  readonly chain: readonly string[];
}

/**
 * A chain with no rule, or one that loops or leaves the corpus, is read by
 * admins only: no group.
 */
export function documentReaders(
  /** Its folder; `null` is the root. */
  parentId: string | null,
  previous: Partial<PublishedReaders> | undefined,
  rules: ReadonlyMap<string, AccessRule>,
  corpus: CorpusStructure,
): DocumentReaders {
  const resolved = chainReaders(parentId, rules, corpus);
  const chain = folderChain(parentId, corpus);
  const next = nextPublishedReaders(
    {
      readers: resolved.kind === 'readers' ? resolved.readers : [],
      chain,
      rules: chainRules(chain, rules),
    },
    previous,
  );
  return { ...next, chain };
}
