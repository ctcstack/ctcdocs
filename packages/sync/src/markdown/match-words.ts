/** How the project's names and values are looked for in a document's text. */

/** A text as two are compared: without case, one way of writing an accent. */
export const folded = (value: string) =>
  value.normalize('NFC').toLocaleLowerCase('en');

/**
 * A text as part of a pattern. A hyphen stays as it is: with the `u` flag,
 * escaping one is an error.
 */
export const escaped = (value: string) =>
  value.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&');

/** A pattern that is not part of a longer word, in any alphabet. */
export const word = (pattern: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'iu');

/** A header line can run into the text after it; its start is enough. */
export const shortened = (value: string) => {
  const characters = [...value];
  return characters.length > 60
    ? `${characters.slice(0, 60).join('').trimEnd()}…`
    : value;
};
