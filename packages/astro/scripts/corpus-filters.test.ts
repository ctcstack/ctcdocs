import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';

import {
  choiceOf,
  type Filter,
  mountCorpusFilters,
  NOT_SET,
  optionsOf,
  rowValues,
  searchOf,
  shownLabel,
  withChosen,
} from './corpus-filters';

/** A row of the page, which names each label it has nothing for too. */
const row = (group: string, data: Record<string, string>) =>
  rowValues(group, { type: '', status: '', owner: '', ...data });
const ROWS = [
  row('Teams', { subfolder: 'Sales', type: 'Guide', status: 'Active' }),
  row('Teams', { subfolder: 'Ads', type: 'Policy', owner: 'Kim' }),
  row('Teams', { type: 'Guide', status: 'Old', owner: 'Ann' }),
  row('Tools', { type: '', status: 'Active' }),
];

describe('what the filters offer', () => {
  it('is the folders in the order of the page, each with those inside it', () => {
    expect(optionsOf('section', ROWS)).toEqual([
      { value: 'Teams', label: 'Teams', nested: false },
      { value: 'Teams\nAds', label: 'Ads', nested: true },
      { value: 'Teams\nSales', label: 'Sales', nested: true },
      { value: 'Tools', label: 'Tools', nested: false },
    ]);
  });

  it('is every value by name, and last what says nothing', () => {
    expect(optionsOf('status', ROWS).map(({ label }) => label)).toEqual([
      'Active',
      'Old',
      NOT_SET,
    ]);
  });

  it('is nothing for a filter no document says anything for', () => {
    expect(optionsOf('owner', [row('Tools', {})])).toEqual([]);
  });

  it('counts no document as saying nothing where the page does not tell', () => {
    const closed = rowValues('Tools', { type: 'Guide' });
    expect(closed).toMatchObject({ type: ['Guide'], status: [], owner: [] });
    expect(
      optionsOf('status', [row('Tools', { status: 'Active' }), closed]),
    ).toEqual([{ value: 'Active', label: 'Active', nested: false }]);
  });

  it('is also what was chosen and no document has', () => {
    const offered = optionsOf('type', [row('Tools', { type: 'Guide' })]);
    expect(withChosen(offered, new Set(['Guide']))).toEqual(offered);
    expect(
      withChosen(offered, new Set(['Memo', 'Teams\nAds', ''])).slice(1),
    ).toEqual([
      { value: 'Memo', label: 'Memo', nested: false },
      { value: 'Teams\nAds', label: 'Teams / Ads', nested: false },
      { value: '', label: NOT_SET, nested: false },
    ]);
  });
});

describe('the address', () => {
  it('names several values, one that says nothing, and what else it said', () => {
    const search = '?ref=mail&section=Teams%0AAds&status=Active&status=';
    const choice = choiceOf(search);
    expect([...choice.status]).toEqual(['Active', '']);
    expect(searchOf(choice, search)).toBe(search);
    expect(searchOf(choiceOf(''), search)).toBe('?ref=mail');
    expect(searchOf(choiceOf(''), '')).toBe('');
  });
});

describe('shownLabel', () => {
  it.each([
    [3, 3, '3 documents'],
    [1, 1, '1 document'],
    [2, 3, 'Showing 2 of 3 documents'],
    [0, 3, 'None of 3 documents match these filters'],
  ])('%i of %i', (shown, all, label) => {
    expect(shownLabel(shown, all)).toBe(label);
  });
});

/** The page with `search` in its address, its filters mounted. */
function mounted(search: string, index = INDEX) {
  const { document } = parseHTML(
    `<html><body><corpus-filters hidden><form><div>${(
      ['section', 'type', 'status', 'owner'] as Filter[]
    )
      .map(
        (name) =>
          `<details data-filter="${name}"><summary>${name}<span data-chosen hidden></span></summary><ul></ul></details>`,
      )
      .join(
        '',
      )}<button data-clear hidden type="button"></button><button data-copy hidden type="button"></button></div><span data-copied></span><p data-shown></p></form></corpus-filters>${index}</body></html>`,
  );
  const addresses: string[] = [];
  const location = { pathname: '/documents/', search, hash: '#teams' };
  const view = document.defaultView as unknown as Record<string, unknown> &
    typeof globalThis;
  const page = new Proxy(view, {
    get: (target, key) =>
      key === 'location'
        ? location
        : key === 'navigator'
          ? { clipboard: {} }
          : key === 'history'
            ? {
                state: null,
                replaceState: (_: unknown, __: string, address: string) => {
                  addresses.push(address);
                  location.search = new URL(
                    address,
                    'https://x.invalid',
                  ).search;
                },
              }
            : Reflect.get(target, key),
  });
  Object.defineProperty(document, 'defaultView', { value: page });
  const host = document.querySelector('corpus-filters') as HTMLElement;
  mountCorpusFilters(host);
  const box = (name: Filter, value: string) => {
    const found = [
      ...host.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`),
    ].find((input) => input.getAttribute('value') === value);
    if (!found) {
      throw new Error(`No ${name} ${value}.`);
    }
    return found;
  };
  return {
    host,
    addresses,
    box,
    choose: (name: Filter, value: string, checked = true) => {
      box(name, value).checked = checked;
      host.querySelector('form')?.dispatchEvent(new view.Event('change'));
    },
    count: (name: Filter, value: string) =>
      box(name, value).closest('label')?.querySelector('.corpus-filter-count')
        ?.textContent,
    clear: () =>
      host
        .querySelector('[data-clear]')
        ?.dispatchEvent(new view.Event('click')),
    shown: () =>
      [...document.querySelectorAll<HTMLElement>('.corpus-list > li')]
        .filter((row) => !row.hidden)
        .map((row) => row.textContent),
    groups: () =>
      [...document.querySelectorAll<HTMLElement>('.corpus-group')]
        .filter((group) => !group.hidden)
        .map((group) => group.querySelector('h2')?.textContent),
    says: () => host.querySelector('[data-shown]')?.textContent,
    /** The browser's Back, to the address with `search`. */
    back: (to: string) => {
      location.search = to;
      view.dispatchEvent(new view.Event('popstate'));
    },
    focus: (element: Element | null) =>
      element?.dispatchEvent(new view.Event('focusin', { bubbles: true })),
  };
}

const INDEX = `
  <section class="corpus-group"><h2 class="corpus-group-title">Teams</h2><ul class="corpus-list">
    <li data-subfolder="Sales" data-type="Guide" data-status="Active" data-owner="">a</li>
    <li data-subfolder="Ads" data-type="Policy" data-status="" data-owner="">b</li>
    <li data-subfolder="" data-type="Guide" data-status="Old" data-owner="">c</li>
  </ul></section>
  <section class="corpus-group"><h2 class="corpus-group-title">Tools</h2><ul class="corpus-list">
    <li data-subfolder="" data-type="" data-status="Active" data-owner="">d</li>
  </ul></section>`;

describe('mountCorpusFilters', () => {
  it('shows every document at first, and no filter without a value', () => {
    const page = mounted('');
    expect(page.host.hidden).toBe(false);
    expect(page.shown()).toEqual(['a', 'b', 'c', 'd']);
    expect(page.says()).toBe('4 documents');
    expect(page.addresses).toEqual([]);
    const menu = (name: Filter) =>
      page.host.querySelector<HTMLElement>(`[data-filter="${name}"]`);
    expect(menu('owner')?.hidden).toBe(true);
    expect(menu('status')?.hidden).toBe(false);
  });

  it('takes any value within a filter and every filter together', () => {
    const page = mounted('');
    page.choose('status', 'Active');
    expect(page.shown()).toEqual(['a', 'd']);
    page.choose('status', '');
    expect(page.shown()).toEqual(['a', 'b', 'd']);
    page.choose('section', 'Teams');
    expect(page.shown()).toEqual(['a', 'b']);
    expect(page.groups()).toEqual(['Teams']);
    expect(page.says()).toBe('Showing 2 of 4 documents');
    expect(page.addresses.at(-1)).toBe(
      '/documents/?section=Teams&status=Active&status=#teams',
    );
    // What each value would show, with the other filters as they are.
    expect(page.count('status', 'Old')).toBe('1');
    expect(page.count('section', 'Tools')).toBe('1');
    expect(page.count('type', '')).toBe('0');

    page.clear();
    expect(page.shown()).toHaveLength(4);
    expect(page.addresses.at(-1)).toBe('/documents/#teams');
  });

  it('opens on the view an address names', () => {
    const page = mounted('?section=Teams%0AAds');
    expect(page.shown()).toEqual(['b']);
    expect(page.box('section', 'Teams\nAds').checked).toBe(true);
    expect(page.addresses).toEqual([]);
  });

  it('shows nothing, and says so, for a view no document is in any longer', () => {
    const page = mounted('?status=Active&owner=Kim');
    expect(page.shown()).toEqual([]);
    expect(page.says()).toBe('None of 4 documents match these filters');
    expect(page.box('owner', 'Kim').checked).toBe(true);
    expect(page.count('owner', 'Kim')).toBe('0');
    expect(page.addresses).toEqual([]);

    page.choose('owner', 'Kim', false);
    expect(page.shown()).toEqual(['a', 'd']);
  });

  it('follows the address back to the view before', () => {
    const page = mounted('?status=Old');
    page.choose('status', 'Old', false);
    page.choose('status', 'Active');
    expect(page.shown()).toEqual(['a', 'd']);
    page.back('');
    expect(page.shown()).toHaveLength(4);
    expect(page.box('status', 'Active').checked).toBe(false);
    page.back('?status=Old');
    expect(page.shown()).toEqual(['c']);
  });

  it('closes an open menu once the focus is elsewhere', () => {
    const page = mounted('');
    const menu = page.host.querySelector<HTMLDetailsElement>(
      '[data-filter="status"]',
    );
    if (!menu) {
      throw new Error('No status menu.');
    }
    menu.open = true;
    page.focus(page.box('status', 'Active'));
    expect(menu.open).toBe(true);
    page.focus(page.host.querySelector('[data-filter="type"] summary'));
    expect(menu.open).toBe(false);
  });

  it('stays out of a page without documents', () => {
    expect(mounted('', '<p>No documents</p>').host.hidden).toBe(true);
  });
});
