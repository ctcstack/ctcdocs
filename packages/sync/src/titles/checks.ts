/**
 * What the content health page asks editors to fix, and how (ADR-024).
 *
 * Each check is one action a person can take in Google Docs or Drive, worded
 * for the person taking it. The wording lives here, once, and travels in the
 * report, so the page, the job summary and the terminal say the same thing.
 */

export type CheckSeverity = 'fix' | 'note';

export type CheckCode =
  | 'heading-mixes-alphabets'
  | 'heading-from-another-document'
  | 'empty-document'
  | 'heading-skips-level'
  | 'heading-repeated'
  | 'file-name-copy-of'
  | 'file-name-extension'
  | 'file-name-underscores'
  | 'file-name-spaces';

export interface Check {
  code: CheckCode;
  severity: CheckSeverity;
  title: string;
  /** The instruction in a few words, for a summary line. */
  action: string;
  instruction: string;
}

export const SEVERITY_LABELS: Readonly<Record<CheckSeverity, string>> = {
  fix: 'Fix',
  note: 'Worth a look',
};

/** In the order the page shows them: what is wrong first, tidiness last. */
export const CHECKS: readonly Check[] = [
  {
    code: 'heading-mixes-alphabets',
    severity: 'fix',
    title: 'A heading mixes alphabets',
    action: 'Retype the letter named',
    instruction:
      'A letter in the heading was typed on the other keyboard layout. It looks right, but search does not find the word. Open the heading and retype the letter named below.',
  },
  {
    code: 'heading-from-another-document',
    severity: 'fix',
    title: "The document opens with another document's title",
    action: 'Replace the first heading',
    instruction:
      "The first heading is the title of a different document, most likely copied along with a template. Replace it with this document's own title.",
  },
  {
    code: 'empty-document',
    severity: 'fix',
    title: 'The document is empty',
    action: 'Write it, or move it out',
    instruction:
      'Nothing in it can be published. Write the content, or move the document out of the published folders.',
  },
  {
    code: 'heading-skips-level',
    severity: 'note',
    title: 'A heading skips a level',
    action: 'Fix the heading level',
    instruction:
      'The heading is more than one level below the heading before it, such as a Heading 4 straight after a Heading 2. Screen readers, the contents list beside the page and AI agents take it for part of a section that is not there. Change it to the level in between, or add the heading it belongs under.',
  },
  {
    code: 'heading-repeated',
    severity: 'note',
    title: 'Two headings say the same',
    action: 'Rename or merge the headings',
    instruction:
      'An earlier heading in the document has the same words. A link to a section, the contents list beside the page and an AI agent quoting a section cannot tell the two apart. If they are different sections, name each for what it covers; if one repeats the other, merge them.',
  },
  {
    code: 'file-name-copy-of',
    severity: 'note',
    title: 'The file name starts with “Copy of”',
    action: 'Rename the file in Drive',
    instruction:
      'Google adds this when a file is copied. Rename the file in Drive without it.',
  },
  {
    code: 'file-name-extension',
    severity: 'note',
    title: 'The file name ends with a file extension',
    action: 'Remove the extension',
    instruction:
      'Remove the extension, such as “.doc”, from the name in Drive. It is left over from an upload.',
  },
  {
    code: 'file-name-underscores',
    severity: 'note',
    title: 'The file name uses underscores',
    action: 'Use spaces in the name',
    instruction:
      'The site shows the file name as the page title, underscores included. Use spaces instead, or “ — ” where Drive replaced a colon with “_”.',
  },
  {
    code: 'file-name-spaces',
    severity: 'note',
    title: 'The file name has extra spaces',
    action: 'Remove the extra spaces',
    instruction:
      'Remove the spaces at the start or end of the name, or doubled between words.',
  },
];

/**
 * The checks of the title convention ADR-024 proposed, which no project took
 * up; a project's own rules took their place (ADR-061). A report an earlier
 * version wrote may still name them.
 */
export const RETIRED_CHECK_CODES = [
  'title-styled-as-heading-1',
  'title-missing',
  'title-not-first',
  'title-style-on-section',
] as const;
