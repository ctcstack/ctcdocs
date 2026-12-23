/**
 * International bank account numbers (ISO 13616): whether a value is one, and
 * how many a text holds. A number's length is set by its country and its
 * check digits by the rest of it, so a serial or an order number is not
 * taken for one.
 */

/** The characters of an account number, by the country that issues it. */
const LENGTHS: ReadonlyMap<string, number> = new Map(
  (
    'AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 ' +
    'CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 FO18 FR27 GB22 ' +
    'GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 ' +
    'KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 ' +
    'MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 ' +
    'RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 ' +
    'UA29 VA22 VG24 XK20 YE30'
  )
    .split(' ')
    .map((entry) => [entry.slice(0, 2), Number(entry.slice(2))]),
);

const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u;
/** Where one may start: two letters and two digits, not inside a word. */
const START = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}/gu;
/** People group the characters by spaces or hyphens. */
const GROUPING = /[ \u00a0\u202f-]/u;

/** The rearranged number, letters as 10 to 35, is 1 mod 97. */
export function isIban(value: string): boolean {
  const iban = value.replaceAll(' ', '');
  if (!IBAN.test(iban)) {
    return false;
  }
  let remainder = 0;
  for (const character of iban.slice(4) + iban.slice(0, 4)) {
    remainder = Number(`${remainder}${parseInt(character, 36)}`) % 97;
  }
  return remainder === 1;
}

/** The number that starts at `from`, if one does. */
function ibanAt(text: string, from: number): string | undefined {
  const length = LENGTHS.get(text.slice(from, from + 2));
  if (length === undefined) {
    return undefined;
  }
  let found = '';
  let index = from;
  while (found.length < length) {
    const character = text.charAt(index);
    if (/[A-Z0-9]/u.test(character)) {
      found += character;
    } else if (!GROUPING.test(character)) {
      return undefined;
    }
    index += 1;
  }
  // One more letter or digit, and it is a longer code of another kind.
  return /[\p{L}\p{N}]/u.test(text.charAt(index)) || !isIban(found)
    ? undefined
    : found;
}

/** How many different account numbers a text holds. */
export function countIbans(text: string): number {
  const found = new Set<string>();
  for (const { index } of text.matchAll(START)) {
    const iban = ibanAt(text, index);
    if (iban) {
      found.add(iban);
    }
  }
  return found.size;
}
