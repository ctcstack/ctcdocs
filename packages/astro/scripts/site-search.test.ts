import { describe, expect, it } from 'vitest';

import { SITE_SEARCH_ROUTE as WORKER_ROUTE } from '../worker/access-map';
import { queryWords as workerWords } from '../worker/search/excerpt';
import { SITE_QUERY_CHARACTERS as WORKER_QUERY_CHARACTERS } from '../worker/search/site-search';
import {
  askSiteSearch,
  filled,
  highlighted,
  queryWords,
  SITE_QUERY_CHARACTERS,
  SITE_SEARCH_ROUTE,
} from './site-search';

const answering = (status: number, body: unknown) =>
  (async () =>
    new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

const ask = (fetcher: typeof fetch) =>
  askSiteSearch('plan', new AbortController().signal, fetcher);

describe('askSiteSearch', () => {
  it('asks the route the Worker answers, with what it takes', () => {
    expect(SITE_SEARCH_ROUTE).toBe(WORKER_ROUTE);
    expect(SITE_QUERY_CHARACTERS).toBe(WORKER_QUERY_CHARACTERS);
  });

  it('sends the query, without a cache', async () => {
    let asked: [string, RequestInit | undefined] | undefined;
    await askSiteSearch('a plan & more', new AbortController().signal, (async (
      url: string,
      init?: RequestInit,
    ) => {
      asked = [url, init];
      return new Response('{"results":[]}');
    }) as unknown as typeof fetch);
    expect(asked?.[0]).toBe('/_kb/search?q=a+plan+%26+more');
    expect(asked?.[1]).toMatchObject({
      cache: 'no-store',
      credentials: 'same-origin',
    });
  });

  it('keeps only results with a title and a link on this site', async () => {
    const answer = await ask(
      answering(200, {
        results: [
          { title: 'Alpha', href: '/guides/alpha/', excerpt: 'About the plan' },
          { title: 'Beta', href: '/guides/beta/', excerpt: '' },
          {
            title: 'Gamma',
            href: '/guides/gamma/',
            status: { text: 'Old', mark: 'retired' },
          },
          { title: 'Delta', href: '/guides/delta/', status: 'Old' },
          { title: 'Away', href: 'https://elsewhere.example/' },
          { title: 'Script', href: 'javascript:alert(1)' },
          { title: 'Relative', href: '//elsewhere.example/' },
          { title: 'Backslash', href: '/\\elsewhere.example/' },
          { title: 'Tab', href: '/\t/elsewhere.example/' },
          { title: 'Dot', href: '/.//elsewhere.example/' },
          { title: 'Newline', href: '/\n/elsewhere.example/' },
          { title: 3, href: '/three/' },
          null,
        ],
      }),
    );
    expect(answer).toEqual({
      kind: 'results',
      hits: [
        { title: 'Alpha', href: '/guides/alpha/', excerpt: 'About the plan' },
        { title: 'Beta', href: '/guides/beta/' },
        {
          title: 'Gamma',
          href: '/guides/gamma/',
          status: { text: 'Old', mark: 'retired' },
        },
        { title: 'Delta', href: '/guides/delta/' },
      ],
    });
  });

  it('tells a limit from any other failure', async () => {
    expect(await ask(answering(429, 'Too many'))).toEqual({ kind: 'limited' });
    expect(await ask(answering(503, 'Down'))).toEqual({ kind: 'unavailable' });
    expect(await ask(answering(200, { results: 'no' }))).toEqual({
      kind: 'unavailable',
    });
    expect(
      await ask((async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch),
    ).toEqual({ kind: 'unavailable' });
  });

  it('rejects a search the page aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      askSiteSearch('plan', controller.signal, (async () => {
        throw new DOMException('Aborted', 'AbortError');
      }) as unknown as typeof fetch),
    ).rejects.toThrow('Aborted');
  });
});

describe('highlighted', () => {
  it('marks the words an excerpt was cut around', () => {
    expect(queryWords('Plan, a TRIP!')).toEqual(workerWords('Plan, a TRIP!'));
  });

  it('marks every match of a word, whatever its case, and the longest first', () => {
    expect(highlighted('Plans and the plan.', 'plan plans')).toEqual([
      { text: 'Plans', marked: true },
      { text: ' and the ', marked: false },
      { text: 'plan', marked: true },
      { text: '.', marked: false },
    ]);
  });

  it('leaves text unmarked without words to look for', () => {
    expect(highlighted('A plan', 'a')).toEqual([
      { text: 'A plan', marked: false },
    ]);
    expect(highlighted('', 'plan')).toEqual([]);
  });

  it('marks nothing where lower case changes the length', () => {
    expect(highlighted('İstanbul plan', 'plan')).toEqual([
      { text: 'İstanbul plan', marked: false },
    ]);
  });
});

describe('filled', () => {
  it('fills a Pagefind message', () => {
    expect(filled('[COUNT] results for [SEARCH_TERM]', 'plan', 3)).toBe(
      '3 results for plan',
    );
  });
});
