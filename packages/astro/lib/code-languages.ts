/**
 * The languages a code block is highlighted in, by every name Shiki answers
 * to for them, with the Shiki language each name loads.
 *
 * The site's build and the publisher (ADR-053) both highlight these and
 * nothing else: a block in any other language is shown as plain text
 * (`remarkCodeLanguages`). The publisher's bundle then carries these
 * grammars alone, which keeps it a fifth of the size the whole set of Shiki
 * grammars makes it. A language joins by adding its names here and its
 * grammar to the publisher's `render/shiki-languages.ts`; a test checks the
 * names against Shiki's own.
 */
export const CODE_LANGUAGES: Readonly<Record<string, string>> = {
  bash: 'shellscript',
  cjs: 'javascript',
  css: 'css',
  csv: 'csv',
  cts: 'typescript',
  diff: 'diff',
  docker: 'docker',
  dockerfile: 'docker',
  go: 'go',
  gql: 'graphql',
  graphql: 'graphql',
  html: 'html',
  http: 'http',
  ini: 'ini',
  java: 'java',
  javascript: 'javascript',
  js: 'javascript',
  json: 'json',
  jsonc: 'jsonc',
  jsx: 'jsx',
  markdown: 'markdown',
  md: 'markdown',
  mjs: 'javascript',
  mts: 'typescript',
  php: 'php',
  powershell: 'powershell',
  properties: 'ini',
  ps: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  py: 'python',
  python: 'python',
  rb: 'ruby',
  ruby: 'ruby',
  sh: 'shellscript',
  shell: 'shellscript',
  shellscript: 'shellscript',
  sql: 'sql',
  toml: 'toml',
  ts: 'typescript',
  tsx: 'tsx',
  typescript: 'typescript',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  zsh: 'shellscript',
};

/** The names Shiki shows as plain text without a grammar. */
export const PLAIN_CODE_LANGUAGES: readonly string[] = [
  'ansi',
  'plain',
  'plaintext',
  'text',
  'txt',
];
