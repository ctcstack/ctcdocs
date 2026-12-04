import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';

import { focusWhenScrollable } from './table-scroll';

/** A table wrapper whose content and box are the given widths. */
function wrapper(scrollWidth: number, clientWidth: number): HTMLElement {
  const { document } = parseHTML(
    '<html><body><div class="kb-table" tabindex="0"><table></table></div></body></html>',
  );
  const element = document.querySelector('.kb-table') as HTMLElement;
  Object.defineProperty(element, 'scrollWidth', { value: scrollWidth });
  Object.defineProperty(element, 'clientWidth', { value: clientWidth });
  return element;
}

describe('focusWhenScrollable', () => {
  it('lets a reader tab to a table wider than its frame', () => {
    const element = wrapper(640, 610);
    element.removeAttribute('tabindex');
    focusWhenScrollable(element);
    expect(element.getAttribute('tabindex')).toBe('0');
  });

  it('adds no tab stop for a table that fits', () => {
    const element = wrapper(610, 610);
    focusWhenScrollable(element);
    expect(element.hasAttribute('tabindex')).toBe(false);
  });
});
