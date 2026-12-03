/**
 * gitleaks' decoder (`detect/codec`): each pass decodes the base64, hex,
 * percent and Unicode escapes it finds in place, and keeps where each decoded
 * value came from, so a finding in decoded text is placed in the original.
 */
import { compile, findAll, findAllGroups } from './regex.js';

interface Range {
  readonly start: number;
  readonly end: number;
}

export interface Segment {
  /** The segments of the pass before, which this one was decoded from. */
  readonly predecessors: readonly Segment[];
  /** Where it is in the original text. */
  readonly original: Range;
  /** Where its encoded value was, in the text of the pass before. */
  readonly encoded: Range;
  /** Where its decoded value is, in this pass's text. */
  readonly decoded: Range;
  readonly depth: number;
}

/** Inclusive at both ends, as gitleaks' `overlaps` is. */
export function overlaps(a: Range, b: Range): boolean {
  return b.start <= a.end && b.end >= a.start;
}

function contains(a: Range, b: Range): boolean {
  return a.start <= b.start && b.end <= a.end;
}

function merge(a: Range, b: Range): Range {
  return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
}

/** How far `b` reaches outside `a`. */
function overflow(a: Range, b: Range): Range {
  const merged = merge(a, b);
  return { start: merged.start - a.start, end: merged.end - a.end };
}

function add(a: Range, b: Range): Range {
  return { start: a.start + b.start, end: a.end + b.end };
}

/** Maps a range of decoded text back to the original text. */
export function toOriginal(
  predecessors: readonly Segment[],
  decoded: Range,
): Range {
  const [first] = predecessors;
  if (first === undefined) {
    return decoded;
  }
  let encoded: Range = { start: 0, end: 0 };
  for (const segment of predecessors) {
    if (!overlaps(segment.decoded, decoded)) {
      continue;
    }
    if (contains(segment.decoded, decoded)) {
      return segment.original;
    }
    const mapped = add(segment.encoded, overflow(segment.decoded, decoded));
    encoded = encoded.end === 0 ? mapped : merge(encoded, mapped);
  }
  if (encoded.end === 0) {
    return decoded;
  }
  return toOriginal(first.predecessors, encoded);
}

/** From the line where the segments start to the end of the one they end on. */
export function currentLine(
  segments: readonly Segment[],
  text: string,
): string {
  const [first, ...rest] = segments;
  if (first === undefined) {
    return text;
  }
  const decoded = rest.reduce(
    (range, segment) => merge(range, segment.decoded),
    first.decoded,
  );
  let start = 0;
  for (let index = decoded.start; index > -1; index -= 1) {
    if (text[index] === '\n') {
      start = index;
      break;
    }
  }
  let end = text.length;
  for (let index = decoded.end; index < end; index += 1) {
    if (text[index] === '\n') {
      end = index;
      break;
    }
  }
  return text.slice(start, end);
}

/** Bytes 0x09 to 0x7E. */
function printable(code: number): boolean {
  return code > 0x08 && code < 0x7f;
}

function hexValue(character: string | undefined): number {
  const code = character?.charCodeAt(0) ?? -1;
  if (code >= 0x30 && code <= 0x39) {
    return code - 0x30;
  }
  if ((code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66)) {
    return (code & 0x0f) + 9;
  }
  return -1;
}

const BASE64_LIKELY = /[0-9+/_-]/u;

/** Go's `StdEncoding`: padded to a multiple of four. */
const STANDARD =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;
/** Go's `RawURLEncoding`: no padding. */
const RAW_URL = /^[A-Za-z0-9_-]*$/u;

/**
 * Base64 as Go decodes it, the bits past the last byte ignored, and kept only
 * if every byte is printable.
 */
function printableBase64(value: string): string {
  const bytes = Uint8Array.from(atob(value), (character) =>
    character.charCodeAt(0),
  );
  return bytes.every(printable) ? new TextDecoder().decode(bytes) : '';
}

function decodeBase64(value: string): string {
  if (!BASE64_LIKELY.test(value)) {
    return '';
  }
  const standard = STANDARD.test(value) ? printableBase64(value) : '';
  if (standard !== '') {
    return standard;
  }
  return RAW_URL.test(value) && value.length % 4 !== 1
    ? printableBase64(value.replaceAll('-', '+').replaceAll('_', '/'))
    : '';
}

function decodeHex(value: string): string {
  if (value.length % 2 !== 0 || !/[0-9]/u.test(value)) {
    return '';
  }
  let text = '';
  for (let index = 0; index < value.length; index += 2) {
    const high = hexValue(value[index]);
    const low = hexValue(value[index + 1]);
    if (high < 0 || low < 0) {
      return '';
    }
    const code = (high << 4) | low;
    if (!printable(code)) {
      return '';
    }
    text += String.fromCharCode(code);
  }
  return text;
}

function decodePercent(value: string): string {
  let text = '';
  let index = 0;
  while (index < value.length) {
    if (value[index] === '%' && index + 2 < value.length) {
      const high = hexValue(value[index + 1]);
      const low = hexValue(value[index + 2]);
      if (high >= 0 && low >= 0) {
        const code = (high << 4) | low;
        if (!printable(code)) {
          return '';
        }
        text += String.fromCharCode(code);
        index += 3;
        continue;
      }
    }
    text += value[index] ?? '';
    index += 1;
  }
  return text;
}

/** A code point as Go writes a rune: a surrogate becomes U+FFFD. */
function rune(code: number): string {
  return String.fromCodePoint(code >= 0xd800 && code <= 0xdfff ? 0xfffd : code);
}

const MULTI_CODE_POINT = compile(
  String.raw`(?:U\+[a-fA-F0-9]{4}(?:\s|$))+`,
  'The Unicode decoder',
);
const ESCAPE = compile(
  String.raw`(?i)\\{1,2}u([a-fA-F0-9]{4})`,
  'The Unicode decoder',
);
const MULTI_ESCAPE = compile(
  String.raw`(?i)(?:\\{1,2}u[a-fA-F0-9]{4})+`,
  'The Unicode decoder',
);

/**
 * Unicode code points ("U+0074 U+006F") or escapes ("\u0074\u006F"). The
 * decoder only ever hands it one of those runs, so gitleaks' fallback for
 * single forms never runs and is left out.
 */
function decodeUnicode(value: string): string {
  let text = value;
  const points = findAll(MULTI_CODE_POINT, value).map(([start, end]) =>
    value.slice(start, end),
  );
  if (points.length > 0) {
    for (const run of points) {
      const decoded = run
        .split(/\s+/u)
        .filter((point) => point.startsWith('U+') && point.length >= 6)
        .map((point) => rune(Number.parseInt(point.slice(2), 16)))
        .join('');
      if (decoded !== '' && decoded !== run) {
        text = text.replace(run, () => decoded);
      }
    }
    return text;
  }
  const escapes = findAll(MULTI_ESCAPE, value).map(([start, end]) =>
    value.slice(start, end),
  );
  for (const run of escapes) {
    const decoded = findAllGroups(ESCAPE, run)
      .map(([, , start = 0, end = 0]) =>
        rune(Number.parseInt(run.slice(start, end), 16)),
      )
      .join('');
    if (decoded !== '' && decoded !== run) {
      text = text.replace(run, () => decoded);
    }
  }
  return text;
}

/** In order of precedence: one that overlaps a higher one waits a pass. */
const ENCODINGS = [
  { pattern: '%[0-9A-Fa-f]{2}(?:.*%[0-9A-Fa-f]{2})?', decode: decodePercent },
  {
    pattern: String.raw`(?:(?:U\+[a-fA-F0-9]{4}(?:\s|$))+|(?i)(?:\\{1,2}u[a-fA-F0-9]{4})+)`,
    decode: decodeUnicode,
  },
  { pattern: '[0-9A-Fa-f]{32,}', decode: decodeHex },
  { pattern: String.raw`[\w\/+-]{16,}={0,2}`, decode: decodeBase64 },
] as const;

const ENCODINGS_PATTERN = compile(
  ENCODINGS.map(({ pattern }) => `(${pattern})`).join('|'),
  'The decoder',
);

interface EncodingMatch extends Range {
  readonly encoding: number;
}

function encodingMatches(text: string): EncodingMatch[] {
  const all: EncodingMatch[] = [];
  for (const bounds of findAllGroups(ENCODINGS_PATTERN, text)) {
    ENCODINGS.forEach((_, encoding) => {
      const start = bounds[2 + encoding * 2] ?? -1;
      if (start > -1) {
        all.push({ encoding, start, end: bounds[3 + encoding * 2] ?? -1 });
      }
    });
  }
  if (all.length === 1) {
    return all;
  }
  // A lower precedence is a higher index.
  return all.filter((match, index) => {
    const previous = all[index - 1];
    const next = all[index + 1];
    return !(
      (previous &&
        overlaps(match, previous) &&
        previous.encoding < match.encoding) ||
      (next && overlaps(match, next) && next.encoding < match.encoding)
    );
  });
}

/** One run's decoder: it remembers what it decoded, as gitleaks' does. */
export function decoder(): (
  text: string,
  predecessors: readonly Segment[],
) => { text: string; segments: Segment[] } {
  const decodedValues = new Map<string, string>();
  return (text, predecessors) => {
    const segments: Segment[] = [];
    const values: string[] = [];
    let shift = 0;
    for (const match of text.length === 0 ? [] : encodingMatches(text)) {
      const encodedValue = text.slice(match.start, match.end);
      let decodedValue = decodedValues.get(encodedValue);
      if (decodedValue === undefined) {
        decodedValue = ENCODINGS[match.encoding]?.decode(encodedValue) ?? '';
        decodedValues.set(encodedValue, decodedValue);
      }
      if (decodedValue.length === 0) {
        continue;
      }
      const range = { start: match.start, end: match.end };
      segments.push({
        predecessors,
        original: toOriginal(predecessors, range),
        encoded: range,
        decoded: {
          start: match.start + shift,
          end: match.start + shift + decodedValue.length,
        },
        depth: 1 + (predecessors[0]?.depth ?? 0),
      });
      values.push(decodedValue);
      shift += decodedValue.length - encodedValue.length;
    }
    if (segments.length === 0) {
      return { text, segments };
    }
    let result = '';
    let position = 0;
    segments.forEach((segment, index) => {
      result +=
        text.slice(position, segment.encoded.start) + (values[index] ?? '');
      position = segment.encoded.end;
    });
    return { text: result + text.slice(position), segments };
  };
}
