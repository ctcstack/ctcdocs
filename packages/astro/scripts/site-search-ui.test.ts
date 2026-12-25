import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';

import { FORM_SCOPE, mountSiteSearch, RESULT_SCOPE } from './site-search-ui';

const answering = (status: number, body: unknown) =>
  (async () =>
    new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

/** The form, mounted in a page of its own, and a way to search with it. */
function mounted(fetcher: typeof fetch) {
  const { document } = parseHTML(
    '<html><body><div id="starlight__search"></div></body></html>',
  );
  const frame = document.getElementById('starlight__search') as HTMLElement;
  const view = document.defaultView as unknown as typeof globalThis;
  mountSiteSearch(
    frame,
    { zero_results: 'Nothing for [SEARCH_TERM]' },
    fetcher,
  );
  const input = frame.querySelector('input') as HTMLInputElement;
  const form = frame.querySelector('form') as HTMLFormElement;
  return {
    frame,
    clear: () =>
      (
        frame.querySelector('.pagefind-ui__search-clear') as HTMLButtonElement
      ).dispatchEvent(new view.Event('click')),
    search: async (query: string) => {
      input.value = query;
      form.dispatchEvent(new view.Event('submit'));
      // The answer is read after the fetch settles.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

describe('mountSiteSearch', () => {
  it('keeps to the classes Pagefind’s stylesheet styles', () => {
    const css = readFileSync(
      createRequire(import.meta.url).resolve('@pagefind/default-ui/css/ui.css'),
      'utf8',
    );
    for (const [name, scope] of [
      ['pagefind-ui__search-input', FORM_SCOPE],
      ['pagefind-ui__drawer', FORM_SCOPE],
      ['pagefind-ui__result', RESULT_SCOPE],
      ['pagefind-ui__result-excerpt', RESULT_SCOPE],
    ]) {
      expect(css).toContain(`.${name}.${scope}`);
    }
  });

  it('draws each result as text, its link on this site, the query’s words marked', async () => {
    const { frame, search } = mounted(
      answering(200, {
        results: [
          {
            title: '<b>Alpha</b>',
            href: '/guides/alpha/',
            excerpt: 'The plan <img src=x>',
            status: { text: 'Old <img src=x>', mark: 'retired' },
          },
          { title: 'Away', href: 'https://elsewhere.example/' },
        ],
      }),
    );
    await search('plan');
    const results = frame.querySelectorAll(
      '.pagefind-ui__results .pagefind-ui__result',
    );
    expect(results.length).toBe(1);
    const link = frame.querySelector('.pagefind-ui__result-link');
    expect(link?.textContent).toBe('<b>Alpha</b>');
    expect(link?.getAttribute('href')).toBe('/guides/alpha/');
    // The status stands beside the link, not in its name.
    const status = frame.querySelector('.kb-status');
    expect(status?.textContent).toBe('Old <img src=x>');
    expect(status?.getAttribute('data-mark')).toBe('retired');
    expect(frame.querySelector('img')).toBeNull();
    expect(frame.querySelector('mark')?.textContent).toBe('plan');
    expect(frame.querySelector('.pagefind-ui__message')?.textContent).toBe(
      '1 result for plan',
    );
  });

  it('says so when nothing is found, the reader is limited, or search is down', async () => {
    const message = async (fetcher: typeof fetch) => {
      const { frame, search } = mounted(fetcher);
      await search('plan');
      return frame.querySelector('.pagefind-ui__message')?.textContent;
    };
    expect(await message(answering(200, { results: [] }))).toBe(
      'Nothing for plan',
    );
    expect(await message(answering(429, 'Too many'))).toBe('Search failed');
    expect(await message(answering(503, 'Down'))).toBe('Search failed');
  });

  it('names its field for assistive technology, in the page’s language', () => {
    const { document } = parseHTML(
      '<html><body><div id="starlight__search"></div></body></html>',
    );
    const frame = document.getElementById('starlight__search') as HTMLElement;
    mountSiteSearch(frame, { placeholder: 'Поиск' }, fetch);
    expect(frame.querySelector('input')?.getAttribute('aria-label')).toBe(
      'Поиск',
    );
  });

  it('asks nothing for an empty query and hides the drawer', async () => {
    let asked = 0;
    const { frame, search } = mounted((async () => {
      asked += 1;
      return new Response('{"results":[]}');
    }) as unknown as typeof fetch);
    await search('   ');
    expect(asked).toBe(0);
    expect(
      frame
        .querySelector('.pagefind-ui__drawer')
        ?.classList.contains('pagefind-ui__hidden'),
    ).toBe(true);
  });

  it('asks again after a failure, and clears its message with the form', async () => {
    let asked = 0;
    const { frame, search, clear } = mounted((async () => {
      asked += 1;
      return new Response('Too many', { status: 429 });
    }) as unknown as typeof fetch);
    const drawer = () => frame.querySelector('.pagefind-ui__drawer')?.classList;
    await search('plan');
    await search('plan');
    expect(asked).toBe(2);
    expect(drawer()?.contains('pagefind-ui__hidden')).toBe(false);
    clear();
    expect(drawer()?.contains('pagefind-ui__hidden')).toBe(true);
    expect(frame.querySelector('.pagefind-ui__message')?.textContent).toBe('');
  });
});
