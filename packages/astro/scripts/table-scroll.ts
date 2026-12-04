/**
 * A table too wide for its frame scrolls inside the wrapper
 * remark-table-scroll adds, and a reader without a pointer reaches it with
 * Tab: the wrapper takes the focus while, and only while, it overflows, so a
 * table that fits adds no stop to the page's tab order.
 *
 * Browser code.
 */

/** Gives the wrapper the focus while its table overflows it. */
export function focusWhenScrollable(wrapper: HTMLElement): void {
  if (wrapper.scrollWidth > wrapper.clientWidth) {
    wrapper.tabIndex = 0;
  } else {
    wrapper.removeAttribute('tabindex');
  }
}

/** Every table wrapper on the page, now and whenever its width changes. */
function watchTableScroll(root: ParentNode = document): void {
  const wrappers = [...root.querySelectorAll<HTMLElement>('.kb-table')];
  wrappers.forEach(focusWhenScrollable);
  if (wrappers.length === 0 || typeof ResizeObserver === 'undefined') {
    return;
  }
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      focusWhenScrollable(entry.target as HTMLElement);
    }
  });
  wrappers.forEach((wrapper) => observer.observe(wrapper));
}

if (typeof document !== 'undefined') {
  watchTableScroll();
}
