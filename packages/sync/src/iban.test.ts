import { describe, expect, it } from 'vitest';

import { countIbans, isIban } from './iban.js';

// The examples of the ISO 13616 registry, which belong to no account.
const GERMAN = 'DE89 3704 0044 0532 0130 00';
const BRITISH = 'GB29NWBK60161331926819';

describe('an account number', () => {
  it('is one when its check digits fit the rest', () => {
    expect(isIban(GERMAN)).toBe(true);
    expect(isIban(BRITISH)).toBe(true);
    expect(isIban('DE88 3704 0044 0532 0130 00')).toBe(false);
    expect(isIban('Pricing')).toBe(false);
  });

  it.each<[string, string, number]>([
    ['grouped by spaces', `IBAN: ${GERMAN}, BIC: COBADEFFXXX`, 1],
    ['unbroken, at the end of a sentence', `Pay to ${BRITISH}.`, 1],
    ['grouped by hyphens', GERMAN.replaceAll(' ', '-'), 1],
    ['grouped by no-break spaces', GERMAN.replaceAll(' ', '\u00a0'), 1],
    ['followed by a word', `${BRITISH} is the account`, 1],
    ['written twice', `${GERMAN} or ${GERMAN.replaceAll(' ', '')}`, 1],
    ['two of them', `${GERMAN} ${BRITISH}`, 2],
    ['with a wrong check digit', 'DE88 3704 0044 0532 0130 00', 0],
    ['cut short', 'DE89 3704 0044 0532 0130', 0],
    ['part of a longer code', `${BRITISH}42`, 0],
    ['inside a word', `X${BRITISH}`, 0],
    ['of no country', 'ZZ89 3704 0044 0532 0130 00', 0],
    ['nothing like one', 'Order GB2912 of 3 May', 0],
  ])('is counted in a text: %s', (_case, text, count) => {
    expect(countIbans(text)).toBe(count);
  });
});
