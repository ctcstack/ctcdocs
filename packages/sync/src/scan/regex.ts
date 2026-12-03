/**
 * Go's regular expressions as gitleaks uses them, over re2js: the same RE2
 * syntax, linear in the text, in plain JavaScript that runs in a Worker.
 * Offsets are positions in the JavaScript string.
 */
import { RE2JS } from 're2js';

export type Pattern = RE2JS;

/** Compiles a Go expression; a malformed one throws, naming where it is. */
export function compile(expression: string, where: string): Pattern {
  try {
    return RE2JS.compile(expression);
  } catch {
    throw new Error(`${where}: the regular expression does not compile.`);
  }
}

/** Whether the expression matches anywhere in the text. */
export function test(pattern: Pattern, text: string): boolean {
  return pattern.matcher(text).find();
}

/** The length of the code point at `index`. */
function width(text: string, index: number): number {
  const point = text.codePointAt(index);
  return point !== undefined && point > 0xffff ? 2 : 1;
}

/**
 * Every match as `[start, end]`, as Go's `FindAllStringIndex` finds them:
 * left to right without overlap, and an empty match right after another is
 * not one.
 */
export function findAll(
  pattern: Pattern,
  text: string,
): [start: number, end: number][] {
  const matcher = pattern.matcher(text);
  const matches: [number, number][] = [];
  let position = 0;
  let previousEnd = -1;
  while (position <= text.length && matcher.find(position)) {
    const start = matcher.start();
    const end = matcher.end();
    let accept = true;
    if (end === position) {
      if (start === previousEnd) {
        accept = false;
      }
      position += position < text.length ? width(text, position) : 1;
    } else {
      position = end;
    }
    previousEnd = end;
    if (accept) {
      matches.push([start, end]);
    }
  }
  return matches;
}

/**
 * Every match with its groups' bounds, as Go's `FindAllStringSubmatchIndex`
 * finds them: -1 for a group that took no part.
 */
export function findAllGroups(pattern: Pattern, text: string): number[][] {
  const matcher = pattern.matcher(text);
  const groups = matcher.groupCount();
  return findAll(pattern, text).map(([start]) => {
    matcher.find(start);
    const bounds: number[] = [];
    for (let group = 0; group <= groups; group += 1) {
      bounds.push(matcher.start(group), matcher.end(group));
    }
    return bounds;
  });
}

/**
 * The first match and its groups, as Go's `FindStringSubmatch` answers: an
 * empty string for a group that took no part, and no array without a match.
 */
export function submatch(pattern: Pattern, text: string): string[] | undefined {
  const matcher = pattern.matcher(text);
  if (!matcher.find()) {
    return undefined;
  }
  const groups: string[] = [];
  for (let group = 0; group <= matcher.groupCount(); group += 1) {
    groups.push(matcher.group(group) ?? '');
  }
  return groups;
}
