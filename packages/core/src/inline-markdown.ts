/**
 * One line of inline Markdown that reads as the text it was given: whitespace,
 * newlines included, collapses to single spaces, and every character that
 * would open emphasis, code, a link, HTML or a heading is escaped. Used for
 * titles, which come from Drive names and may contain any of them.
 *
 * Kept apart from the Markdown version's own module, which parses Markdown,
 * so the site Worker can write an index without bundling a parser.
 * Web-standard only.
 */
export function inlineMarkdown(value: string): string {
  return value
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/([\\`*_[\]<>#])/gu, '\\$1');
}
