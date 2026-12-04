/**
 * Shiki's `shiki/langs`, cut to the grammars the platform highlights
 * (`CODE_LANGUAGES`). The publisher's Wrangler configuration aliases
 * `shiki/langs` to this module, so the Worker bundles these grammars and
 * not the whole set: Expressive Code finds a block's grammar here by name.
 *
 * A block in another language never asks for one, because
 * `remarkCodeLanguages` shows it as plain text first. Without the alias the
 * output is the same and the bundle is larger.
 */
import { CODE_LANGUAGES } from '../../../lib/code-languages.js';

type Grammar = () => Promise<{ default: unknown }>;

/** Each Shiki language the platform highlights, by its Shiki ID. */
const GRAMMARS: Readonly<Record<string, Grammar>> = {
  css: () => import('@shikijs/langs/css'),
  csv: () => import('@shikijs/langs/csv'),
  diff: () => import('@shikijs/langs/diff'),
  docker: () => import('@shikijs/langs/docker'),
  go: () => import('@shikijs/langs/go'),
  graphql: () => import('@shikijs/langs/graphql'),
  html: () => import('@shikijs/langs/html'),
  http: () => import('@shikijs/langs/http'),
  ini: () => import('@shikijs/langs/ini'),
  java: () => import('@shikijs/langs/java'),
  javascript: () => import('@shikijs/langs/javascript'),
  json: () => import('@shikijs/langs/json'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  jsx: () => import('@shikijs/langs/jsx'),
  markdown: () => import('@shikijs/langs/markdown'),
  php: () => import('@shikijs/langs/php'),
  powershell: () => import('@shikijs/langs/powershell'),
  python: () => import('@shikijs/langs/python'),
  ruby: () => import('@shikijs/langs/ruby'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  sql: () => import('@shikijs/langs/sql'),
  toml: () => import('@shikijs/langs/toml'),
  tsx: () => import('@shikijs/langs/tsx'),
  typescript: () => import('@shikijs/langs/typescript'),
  xml: () => import('@shikijs/langs/xml'),
  yaml: () => import('@shikijs/langs/yaml'),
};

/** Every name the platform highlights, with its grammar. */
export const bundledLanguages: Readonly<Record<string, Grammar>> =
  Object.fromEntries(
    Object.entries(CODE_LANGUAGES).map(([name, id]) => {
      const grammar = GRAMMARS[id];
      if (grammar === undefined) {
        throw new Error(`No grammar is bundled for ${id}.`);
      }
      return [name, grammar];
    }),
  );
