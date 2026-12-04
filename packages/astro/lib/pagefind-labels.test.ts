import { describe, expect, it } from 'vitest';

import labels from './pagefind-labels.json' with { type: 'json' };
import { pagefindLabels } from './pagefind-labels';

const KEYS = [
  'clear_search',
  'error_search',
  'many_results',
  'one_result',
  'placeholder',
  'search_label',
  'searching',
  'zero_results',
];

describe('pagefindLabels', () => {
  it('holds every label the form shows, in every language', () => {
    for (const strings of Object.values(labels)) {
      expect(Object.keys(strings).sort()).toEqual(KEYS);
    }
  });

  it('chooses a language as Pagefind does, English when it has none', () => {
    expect(pagefindLabels('ru').clear_search).toBe(labels.ru.clear_search);
    expect(pagefindLabels('ru-RU').clear_search).toBe(labels.ru.clear_search);
    expect(pagefindLabels('zh-TW').placeholder).toBe(
      labels['zh-tw'].placeholder,
    );
    expect(pagefindLabels('zh-Hant-TW').placeholder).toBe(
      labels['zh-tw'].placeholder,
    );
    expect(pagefindLabels('xx')).toEqual(labels.en);
    expect(pagefindLabels('not a tag')).toEqual(labels.en);
  });
});
