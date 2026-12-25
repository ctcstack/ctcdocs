/**
 * The full index's filters (components/CorpusFilters.astro, ADR-017): by
 * folder, type, status and owner, over the rows the page already holds.
 *
 * What is offered comes from the rows alone, so a reader sees no value and no
 * count of a document they may not open, and a filter the project's
 * documents say nothing for is not drawn. A document matches a filter when it
 * has any of the values chosen there, and the page shows those that match
 * every filter. Beside each value stands how many documents it would show
 * with the other filters as they are. The address keeps the choice, so a
 * view can be sent to someone.
 *
 * Browser code; what decides and counts is apart from the page, for tests.
 */

/** The filters, in the order the page draws them. */
const FILTERS = ['section', 'type', 'status', 'owner'] as const;
export type Filter = (typeof FILTERS)[number];

/**
 * What a row can be filtered by: its values; `''` where the document says
 * nothing, and none where the page does not tell what it says.
 */
export type RowValues = Readonly<Record<Filter, readonly string[]>>;

/** The values chosen in each filter; none in a filter that is not used. */
export type Choice = Readonly<Record<Filter, ReadonlySet<string>>>;

export interface Option {
  readonly value: string;
  readonly label: string;
  /** Whether it is a folder inside the option above it. */
  readonly nested: boolean;
}

/** What a value that says nothing is called. */
export const NOT_SET = 'Not set';

/**
 * A folder below a group, as the address names it: on a line of its own,
 * since a folder's name may hold any other mark.
 */
const nestedSection = (group: string, subfolder: string) =>
  `${group}\n${subfolder}`;

/** A row's values, from its group's name and its own attributes. */
export function rowValues(
  group: string,
  data: Readonly<Record<string, string | undefined>>,
): RowValues {
  const { subfolder, type, status, owner } = data;
  const told = (value: string | undefined) =>
    value === undefined ? [] : [value];
  return {
    section: subfolder ? [group, nestedSection(group, subfolder)] : [group],
    type: told(type),
    status: told(status),
    owner: told(owner),
  };
}

const byName = (left: string, right: string) => left.localeCompare(right, 'en');

/**
 * The options of a filter, or none for one no document says anything for.
 * Folders stand in the page's order, each followed by those inside it; other
 * values by name, and last what says nothing.
 */
export function optionsOf(
  filter: Filter,
  rows: readonly RowValues[],
): readonly Option[] {
  if (filter === 'section') {
    const folders = new Map<string, Set<string>>();
    for (const { section } of rows) {
      const [group = '', nested] = section;
      const inside = folders.get(group) ?? new Set();
      folders.set(group, inside);
      if (nested !== undefined) {
        inside.add(nested);
      }
    }
    return [...folders].flatMap(([group, inside]) => [
      { value: group, label: group, nested: false },
      ...[...inside].sort(byName).map((value) => ({
        value,
        label: value.slice(nestedSection(group, '').length),
        nested: true,
      })),
    ]);
  }
  const values = new Set(rows.flatMap((row) => row[filter]));
  const silent = values.delete('');
  if (values.size === 0) {
    return [];
  }
  return [
    ...[...values]
      .sort(byName)
      .map((value) => ({ value, label: value, nested: false })),
    ...(silent ? [{ value: '', label: NOT_SET, nested: false }] : []),
  ];
}

/** Whether a row matches every filter but `except`. */
function matches(row: RowValues, choice: Choice, except?: Filter): boolean {
  return FILTERS.every(
    (filter) =>
      filter === except ||
      choice[filter].size === 0 ||
      row[filter].some((value) => choice[filter].has(value)),
  );
}

/** How many documents each value of a filter would show. */
function countsOf(
  filter: Filter,
  rows: readonly RowValues[],
  choice: Choice,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (matches(row, choice, filter)) {
      for (const value of row[filter]) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
  }
  return counts;
}

/** The choice an address names, whether or not the page offers it. */
export function choiceOf(search: string): Choice {
  const params = new URLSearchParams(search);
  const chosen = (filter: Filter) => new Set(params.getAll(filter));
  return {
    section: chosen('section'),
    type: chosen('type'),
    status: chosen('status'),
    owner: chosen('owner'),
  };
}

/**
 * The options with those chosen that no document has any longer, or none the
 * reader may open: a saved view then says that nothing matches, rather than
 * show every document.
 */
export function withChosen(
  options: readonly Option[],
  chosen: ReadonlySet<string>,
): readonly Option[] {
  const offered = new Set(options.map(({ value }) => value));
  return [
    ...options,
    ...[...chosen]
      .filter((value) => !offered.has(value))
      .map((value) => ({
        value,
        label: value.replace('\n', ' / ') || NOT_SET,
        nested: false,
      })),
  ];
}

/**
 * The query of an address that names `choice`, keeping whatever else the
 * address says, or nothing for one that says no more.
 */
export function searchOf(choice: Choice, search: string): string {
  const params = new URLSearchParams(search);
  for (const filter of FILTERS) {
    params.delete(filter);
    for (const value of choice[filter]) {
      params.append(filter, value);
    }
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** What the page says it shows. */
export function shownLabel(shown: number, all: number): string {
  const documents = all === 1 ? 'document' : 'documents';
  return shown === all
    ? `${all} ${documents}`
    : shown === 0
      ? `None of ${all} ${documents} match these filters`
      : `Showing ${shown} of ${all} ${documents}`;
}

interface Row {
  readonly element: HTMLElement;
  readonly values: RowValues;
}

/** Draws the filters over the index on the page and applies the address's. */
export function mountCorpusFilters(host: HTMLElement): void {
  const doc = host.ownerDocument;
  const page = doc.defaultView;
  const form = host.querySelector('form');
  const status = host.querySelector<HTMLElement>('[data-shown]');
  const clear = host.querySelector<HTMLElement>('[data-clear]');
  const copy = host.querySelector<HTMLElement>('[data-copy]');
  const copied = host.querySelector<HTMLElement>('[data-copied]');
  const groups = [...doc.querySelectorAll<HTMLElement>('.corpus-group')];
  const rows: Row[] = groups.flatMap((group) => {
    const label =
      group.querySelector('.corpus-group-title')?.textContent.trim() ?? '';
    return [...group.querySelectorAll<HTMLElement>('.corpus-list > li')].map(
      (element) => ({ element, values: rowValues(label, element.dataset) }),
    );
  });
  if (!page || !form || !status || !clear || !copy || !copied || !rows.length) {
    return;
  }
  const values = rows.map((row) => row.values);
  const menus = new Map<Filter, HTMLDetailsElement>();
  for (const menu of form.querySelectorAll<HTMLDetailsElement>('details')) {
    menus.set(menu.dataset.filter as Filter, menu);
  }

  const chosenAtStart = choiceOf(page.location.search);
  for (const [filter, menu] of menus) {
    const list = menu.querySelector('ul');
    const options = withChosen(
      optionsOf(filter, values),
      chosenAtStart[filter],
    );
    menu.hidden = options.length === 0;
    for (const { value, label, nested } of options) {
      const item = doc.createElement('li');
      item.toggleAttribute('data-nested', nested);
      const field = doc.createElement('label');
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.name = filter;
      box.value = value;
      box.checked = chosenAtStart[filter].has(value);
      const name = doc.createElement('span');
      name.textContent = label;
      const count = doc.createElement('span');
      count.className = 'corpus-filter-count';
      field.append(box, name, count);
      item.append(field);
      list?.append(item);
    }
  }

  const boxes = [
    ...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ];
  const choice = (): Choice => {
    const chosen = (filter: Filter) =>
      new Set(
        boxes
          .filter((box) => box.name === filter && box.checked)
          .map((box) => box.value),
      );
    return {
      section: chosen('section'),
      type: chosen('type'),
      status: chosen('status'),
      owner: chosen('owner'),
    };
  };

  const apply = () => {
    const now = choice();
    let shown = 0;
    for (const row of rows) {
      const kept = matches(row.values, now);
      row.element.hidden = !kept;
      shown += kept ? 1 : 0;
    }
    for (const group of groups) {
      group.hidden = !group.querySelector('.corpus-list > li:not([hidden])');
    }
    for (const [filter, menu] of menus) {
      const counts = countsOf(filter, values, now);
      for (const box of boxes.filter(({ name }) => name === filter)) {
        const found = counts.get(box.value) ?? 0;
        const label = box.closest('label');
        const count = label?.querySelector('.corpus-filter-count');
        if (count) {
          count.textContent = String(found);
        }
        label?.toggleAttribute('data-none', found === 0);
      }
      const chosen = menu.querySelector<HTMLElement>('[data-chosen]');
      if (chosen) {
        chosen.hidden = now[filter].size === 0;
        chosen.textContent = String(now[filter].size);
      }
    }
    const filtered = FILTERS.some((filter) => now[filter].size > 0);
    clear.hidden = !filtered;
    copy.hidden = !filtered || !page.navigator.clipboard;
    status.textContent = shownLabel(shown, rows.length);
    const { pathname, search, hash } = page.location;
    const query = searchOf(now, search);
    if (query !== search) {
      page.history.replaceState(
        page.history.state,
        '',
        `${pathname}${query}${hash}`,
      );
    }
  };

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', apply);
  // Going back to a view the address named before.
  page.addEventListener('popstate', () => {
    const named = choiceOf(page.location.search);
    for (const box of boxes) {
      box.checked = named[box.name as Filter].has(box.value);
    }
    apply();
  });
  clear.addEventListener('click', () => {
    for (const box of boxes) {
      box.checked = false;
    }
    apply();
    // The button that held the focus is gone.
    menus.get('section')?.querySelector('summary')?.focus();
  });
  copy.addEventListener('click', async () => {
    try {
      await page.navigator.clipboard.writeText(page.location.href);
      copy.textContent = 'Link copied';
    } catch {
      copy.textContent = 'Copy the address bar';
    }
    copied.textContent = copy.textContent;
    setTimeout(() => {
      copy.textContent = 'Copy link';
      copied.textContent = '';
    }, 2000);
  });

  // One menu at a time, closed by Escape or by going elsewhere.
  const closeOthers = (kept?: HTMLDetailsElement) => {
    for (const menu of menus.values()) {
      if (menu !== kept) {
        menu.open = false;
      }
    }
  };
  for (const menu of menus.values()) {
    menu.addEventListener('toggle', () => {
      if (menu.open) {
        closeOthers(menu);
      }
    });
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && menu.open) {
        menu.open = false;
        menu.querySelector('summary')?.focus();
      }
    });
  }
  // An open one would cover whatever takes the focus next.
  for (const gone of ['click', 'focusin']) {
    doc.addEventListener(gone, (event) =>
      closeOthers(
        [...menus.values()].find((menu) => menu.contains(event.target as Node)),
      ),
    );
  }

  apply();
  host.hidden = false;
}
