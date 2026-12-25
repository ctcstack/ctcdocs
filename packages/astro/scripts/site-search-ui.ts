/**
 * A store project's search form and results (ADR-053), drawn with Pagefind's
 * own classes so that Starlight's styles and the insights beacon, which
 * read them, see the same page Pagefind would draw.
 *
 * Browser code. The results are built as elements with text alone; nothing
 * the Worker answers is ever read as HTML.
 */
import { STATUS_MARK_CLASS } from '../lib/status-mark';
import {
  askSiteSearch,
  filled,
  highlighted,
  SITE_QUERY_CHARACTERS,
  type SiteSearchAnswer,
  type SiteSearchHit,
} from './site-search';

/**
 * The scope classes Pagefind 1.5.2's Svelte build gives its form and its
 * results, which its stylesheet's rules carry; a test keeps them in it.
 */
export const FORM_SCOPE = 'svelte-e9gkc3';
export const RESULT_SCOPE = 'svelte-4xnkmf';

/** How long typing pauses before a search starts. */
const PAUSE_MS = 300;

/**
 * Pagefind's English labels, where the page gives none: a store build
 * gives Pagefind's own for the page's language.
 */
const DEFAULTS: Readonly<Record<string, string>> = {
  placeholder: 'Search',
  search_label: 'Search this site',
  clear_search: 'Clear',
  searching: 'Searching for [SEARCH_TERM]...',
  zero_results: 'No results for [SEARCH_TERM]',
  one_result: '[COUNT] result for [SEARCH_TERM]',
  many_results: '[COUNT] results for [SEARCH_TERM]',
  error_search: 'Search failed',
};

function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  scope: string,
): HTMLElementTagNameMap[K] {
  const made = doc.createElement(tag);
  made.className = `${className} ${scope}`;
  return made;
}

function resultOf(
  doc: Document,
  hit: SiteSearchHit,
  query: string,
): HTMLLIElement {
  const item = element(doc, 'li', 'pagefind-ui__result', RESULT_SCOPE);
  const inner = element(doc, 'div', 'pagefind-ui__result-inner', RESULT_SCOPE);
  const title = element(doc, 'p', 'pagefind-ui__result-title', RESULT_SCOPE);
  const link = element(doc, 'a', 'pagefind-ui__result-link', RESULT_SCOPE);
  link.setAttribute('href', hit.href);
  link.textContent = hit.title;
  title.append(link);
  if (hit.status) {
    const status = doc.createElement('span');
    status.className = STATUS_MARK_CLASS;
    status.dataset.mark = hit.status.mark;
    status.textContent = hit.status.text;
    title.append(' ', status);
  }
  inner.append(title);
  if (hit.excerpt) {
    const excerpt = element(
      doc,
      'p',
      'pagefind-ui__result-excerpt',
      RESULT_SCOPE,
    );
    for (const segment of highlighted(hit.excerpt, query)) {
      if (segment.marked) {
        const mark = doc.createElement('mark');
        mark.textContent = segment.text;
        excerpt.append(mark);
      } else {
        excerpt.append(segment.text);
      }
    }
    inner.append(excerpt);
  }
  item.append(inner);
  return item;
}

/** Draws the form into `frame` and searches as the reader types. */
export function mountSiteSearch(
  frame: HTMLElement,
  translations: Readonly<Record<string, string>>,
  fetchImplementation: typeof fetch = (input, init) => fetch(input, init),
): void {
  const doc = frame.ownerDocument;
  const t = (key: string) => translations[key] ?? DEFAULTS[key] ?? '';

  const root = element(doc, 'div', 'pagefind-ui', FORM_SCOPE);
  const form = element(doc, 'form', 'pagefind-ui__form', FORM_SCOPE);
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', t('search_label'));
  const input = element(doc, 'input', 'pagefind-ui__search-input', FORM_SCOPE);
  input.setAttribute('type', 'text');
  input.setAttribute('placeholder', t('placeholder'));
  input.setAttribute('title', t('placeholder'));
  // A placeholder and a title are not a name every assistive tool reads.
  input.setAttribute('aria-label', t('placeholder'));
  input.setAttribute('autocapitalize', 'none');
  input.setAttribute('enterkeyhint', 'search');
  input.setAttribute('maxlength', String(SITE_QUERY_CHARACTERS));
  const clear = element(doc, 'button', 'pagefind-ui__search-clear', FORM_SCOPE);
  clear.setAttribute('type', 'button');
  clear.textContent = t('clear_search');
  const drawer = element(doc, 'div', 'pagefind-ui__drawer', FORM_SCOPE);
  const area = element(doc, 'div', 'pagefind-ui__results-area', FORM_SCOPE);
  const message = element(doc, 'p', 'pagefind-ui__message', FORM_SCOPE);
  message.setAttribute('role', 'status');
  area.append(message);
  drawer.append(area);
  form.append(input, clear, drawer);
  root.append(form);
  frame.replaceChildren(root);

  let pending: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The query whose answer the drawer shows or awaits; none after a search
   * that failed, so that the same query is asked again.
   */
  let shown: string | undefined = '';
  /** Whether the drawer is open. */
  let open = false;

  const show = (searched: boolean) => {
    open = searched;
    drawer.classList.toggle('pagefind-ui__hidden', !searched);
    clear.classList.toggle('pagefind-ui__suppressed', input.value === '');
  };

  const draw = (query: string, answer: SiteSearchAnswer) => {
    area.querySelector('.pagefind-ui__results')?.remove();
    area.removeAttribute('aria-busy');
    if (answer.kind !== 'results') {
      // Past the reader's limit, or unavailable: either way, asked again.
      message.textContent = t('error_search');
      shown = undefined;
      return;
    }
    const count = answer.hits.length;
    message.textContent = filled(
      t(
        count === 0
          ? 'zero_results'
          : count === 1
            ? 'one_result'
            : 'many_results',
      ),
      query,
      count,
    );
    const list = element(doc, 'ol', 'pagefind-ui__results', FORM_SCOPE);
    list.append(...answer.hits.map((hit) => resultOf(doc, hit, query)));
    area.append(list);
  };

  const search = async () => {
    clearTimeout(timer);
    const query = input.value.trim();
    if (query === shown) {
      return;
    }
    shown = query;
    pending?.abort();
    pending = undefined;
    // Results that are not shown are not counted while they load.
    area.querySelector('.pagefind-ui__results')?.remove();
    if (query === '') {
      message.textContent = '';
      area.removeAttribute('aria-busy');
      show(false);
      return;
    }
    const controller = new AbortController();
    pending = controller;
    message.textContent = filled(t('searching'), query);
    area.setAttribute('aria-busy', 'true');
    show(true);
    try {
      const answer = await askSiteSearch(
        query,
        controller.signal,
        fetchImplementation,
      );
      if (pending === controller) {
        draw(query, answer);
      }
    } catch {
      // A newer search, or the cleared form, took its place.
    }
  };

  input.addEventListener('input', () => {
    show(open);
    clearTimeout(timer);
    timer = setTimeout(() => void search(), PAUSE_MS);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void search();
  });
  clear.addEventListener('click', () => {
    input.value = '';
    void search();
    input.focus();
  });
  show(false);
}
