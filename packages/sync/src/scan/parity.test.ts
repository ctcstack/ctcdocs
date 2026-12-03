/**
 * The port against gitleaks itself, when the pinned release is installed
 * (this repository's CI installs it): both scan one corpus, with the
 * arguments the sync passes, and must find the same rules on the same lines.
 *
 * The corpus is the fixture project's documents and text generated from a
 * fixed seed: every rule's keywords beside random values, the same lines
 * encoded, Markdown the content rules read, and files that make gitleaks
 * read in chunks. No value is written in this file, so it does not match.
 */
import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import { parse as parseToml } from 'smol-toml';
import { afterAll, describe, expect, it } from 'vitest';

import {
  GITLEAKS_FINDINGS_EXIT_CODE,
  gitleaksArguments,
  parseGitleaksReport,
  type SecretFinding,
} from '../automation/secret-scan.js';
import { GITLEAKS_DEFAULT_CONFIGURATION } from './gitleaks-default.js';
import { gitleaksScanner } from './scanner.js';

const run = promisify(execFile);
const binary = process.env.CTCDOCS_GITLEAKS_BINARY;
const repository = resolve(import.meta.dirname, '../../../..');

/** A small seeded generator, so a failure can be run again. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const integer = (below: number) => Math.floor(next() * below);
  const pick = <T>(items: readonly T[]): T => items[integer(items.length)] as T;
  return { next, integer, pick };
}

const ALPHABETS = [
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  '0123456789abcdef',
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/',
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_',
  'abcdefghijklmnopqrstuvwxyz0123456789',
  'абвгдежзиклмнопрстуфхцчшщэюяABCDEF0123456789',
];
const LABELS = [
  'api_key',
  'API Key',
  'apikey',
  'secret',
  'client_secret',
  'token',
  'Access token',
  'password',
  'Pass',
  'auth',
  'Пароль',
  'private_key',
  'key',
  'credentials',
];
const SEPARATORS = [
  ' = ',
  ': ',
  '="',
  "='",
  ' => ',
  '\t',
  ' - ',
  ' | ',
  ':"',
  ' — ',
];
const PROSE = [
  'The quarterly report is due on Friday.',
  'Отчёт за квартал сдаётся в пятницу.',
  'See the onboarding guide for details.',
  '| Name | Value |',
  '|------|-------|',
  '```',
  '',
  '> Note: keep this page up to date.',
];

function generator(seed: number, keywords: readonly string[]) {
  const { integer, pick, next } = random(seed);
  const body = (length: number) => {
    const alphabet = pick(ALPHABETS);
    let text = '';
    for (let index = 0; index < length; index += 1) {
      text += alphabet[integer(alphabet.length)];
    }
    return text;
  };
  const cased = (word: string) => {
    const choice = integer(3);
    return choice === 0
      ? word
      : choice === 1
        ? word.toUpperCase()
        : word.toLowerCase();
  };
  const token = () => {
    const prefix = next() < 0.7 ? cased(pick(keywords)) : '';
    return `${prefix}${body(8 + integer(56))}`;
  };
  const assignment = () => {
    const label = next() < 0.5 ? pick(LABELS) : cased(pick(keywords));
    return `${label}${pick(SEPARATORS)}${token()}${next() < 0.3 ? '"' : ''}`;
  };
  const encode = (text: string) => {
    switch (integer(4)) {
      case 0:
        return Buffer.from(text).toString('base64');
      case 1:
        return Buffer.from(text).toString('hex');
      case 2:
        return [...text]
          .map(
            (character) =>
              `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`,
          )
          .join('');
      default:
        return [...text]
          .map(
            (character) =>
              `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
          )
          .join('');
    }
  };
  const line = (): string => {
    switch (integer(12)) {
      case 0:
      case 1:
      case 2:
        return assignment();
      case 3:
        return `- **${pick(LABELS)}${pick([':', ' -', ' —'])}** \`${token()}\``;
      case 4:
        return `| ${pick(LABELS)} | ${token()} |`;
      case 5:
        return encode(assignment());
      case 6:
        return `curl -u ${body(6)}:${body(12)} https://${body(8)}.example.test/api`;
      case 7:
        return `https://${body(6)}:${body(14)}@${body(8)}.example.test/path`;
      case 8:
        return `${pick(PROSE)} ${token()}`;
      case 9:
        return `eyJ${body(20)}.eyJ${body(30)}.${body(43)}`;
      case 10:
        return `${pick(keywords)}${body(4 + integer(40))}`;
      default:
        return pick(PROSE);
    }
  };
  return { line, assignment, integer, body };
}

async function filesUnder(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'),
    )
    .sort();
}

/** Every rule's keywords in the default configuration. */
function defaultKeywords(): string[] {
  const parsed = parseToml(GITLEAKS_DEFAULT_CONFIGURATION) as {
    rules: { keywords?: string[] }[];
  };
  return [
    ...new Set(parsed.rules.flatMap((rule) => rule.keywords ?? [])),
  ].sort();
}

/**
 * Files gitleaks reads in more than one chunk: one with a blank line now and
 * then, where a chunk runs on to it, and one with none, where it stops 25 kB
 * on. Digits, which no rule reads, and key blocks around each 25 kB: a
 * chunk that ends inside one loses it, so where chunks end shows. Only the
 * rules for key blocks run on them, which keeps them cheap.
 */
async function writeChunkedFiles(
  root: string,
  keywords: readonly string[],
): Promise<void> {
  const { integer, body } = generator(7, keywords);
  const digits = () =>
    Array.from({ length: 9 }, () => String(1000 + integer(9000))).join(' ');
  const marker = (edge: string) => `-----${edge} RSA ${'PRIVATE'} KEY-----`;
  const keyBlock = () =>
    [
      marker('BEGIN'),
      ...Array.from({ length: 12 }, () => body(64)),
      marker('END'),
    ].join('\n');
  for (const [name, blankEvery, size] of [
    // The second chunk of the file without blank lines ends at 153,672
    // bytes: what the 4 KiB buffer held, then 25 kB.
    ['long.md', 40, 130_000],
    ['dense.md', 0, 160_000],
  ] as const) {
    const lines: string[] = [];
    let bytes = 0;
    for (let index = 1; bytes < size; index += 1) {
      const offset = bytes % 25_000;
      const near = offset > 15_000 || offset < 5_000;
      const line =
        blankEvery > 0 && index % blankEvery === 0
          ? ''
          : near && index % 3 === 0
            ? keyBlock()
            : digits();
      lines.push(line);
      bytes += Buffer.byteLength(line) + 1;
    }
    await writeFile(join(root, 'generated', name), lines.join('\n'));
  }
}

async function buildCorpus(root: string, chunked: boolean): Promise<void> {
  const documents = join(repository, 'fixtures/project/src/content/docs');
  for (const path of await filesUnder(documents)) {
    const target = join(root, 'documents', path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(join(documents, path)));
  }
  const keywords = defaultKeywords();
  for (let file = 0; file < 8; file += 1) {
    const { line } = generator(1000 + file, keywords);
    const lines = Array.from({ length: 100 }, line);
    await writeFile(
      join(root, `generated/${String(file).padStart(2, '0')}.md`),
      `${lines.join('\n')}\n`,
    );
  }
  if (chunked) {
    await writeChunkedFiles(root, keywords);
  }
  const { line } = generator(8, keywords);
  await writeFile(
    join(root, 'generated/crlf.md'),
    Array.from({ length: 150 }, line).join('\r\n'),
  );
  await writeFile(
    join(root, 'generated/bom.md'),
    `\uFEFF${Array.from({ length: 50 }, line).join('\n')}`,
  );
  await writeFile(
    join(root, 'generated/one-line.md'),
    `${generator(9, keywords).line()}`,
  );
}

/** Each configuration, and whether its corpus has the chunked files. */
const CONFIGURATIONS = {
  fixture: () =>
    readFile(join(repository, 'fixtures/project/.gitleaks.toml'), 'utf8'),
  'with content rules': async () =>
    `${await readFile(join(repository, 'fixtures/project/.gitleaks.toml'), 'utf8')}\n${await readFile(join(repository, 'docs/examples/gitleaks-content-rules.toml'), 'utf8')}`,
};

const key = (finding: SecretFinding) =>
  `${finding.path}:${finding.ruleId}:${String(finding.line)}`;

describe('the gitleaks port', () => {
  const temporary: string[] = [];
  afterAll(async () => {
    await Promise.all(
      temporary.map((path) => rm(path, { recursive: true, force: true })),
    );
  });

  for (const [name, read] of Object.entries(CONFIGURATIONS)) {
    const chunked = name === 'fixture';
    it.runIf(binary)(
      `finds what gitleaks finds, with the ${name} configuration`,
      async () => {
        const workspace = await mkdtemp(
          join(tmpdir(), 'ctcdocs-gitleaks-parity-'),
        );
        temporary.push(workspace);
        const corpus = join(workspace, 'corpus');
        const settings = join(workspace, 'settings');
        await mkdir(join(corpus, 'generated'), { recursive: true });
        await mkdir(settings, { recursive: true });
        await buildCorpus(corpus, chunked);
        const configuration = await read();
        await writeFile(join(settings, '.gitleaks.toml'), configuration);
        // Ignore two findings the port makes without an ignore file, so that
        // both scans must leave the same ones out.
        const unignored = gitleaksScanner({ configuration }).scan(
          'generated/00.md',
          await readFile(join(corpus, 'generated/00.md')),
        );
        expect(unignored.length).toBeGreaterThan(2);
        const ignore = unignored
          .slice(0, 2)
          .map((finding) => `${key(finding)}\n`)
          .join('');
        await writeFile(join(settings, '.gitleaksignore'), ignore);
        const reportFile = join(workspace, 'report.json');

        await run(
          binary ?? 'gitleaks',
          gitleaksArguments({
            configurationFile: join(settings, '.gitleaks.toml'),
            ignoreDirectory: settings,
            reportFile,
          }),
          { cwd: corpus, maxBuffer: 64 * 1024 * 1024 },
        ).catch((error: unknown) => {
          if (
            (error as { code?: unknown }).code !== GITLEAKS_FINDINGS_EXIT_CODE
          ) {
            throw error;
          }
        });
        const expected = parseGitleaksReport(await readFile(reportFile, 'utf8'))
          .map(key)
          .sort();

        const scanner = gitleaksScanner({ configuration, ignore });
        const actual: string[] = [];
        for (const path of await filesUnder(corpus)) {
          actual.push(
            ...scanner.scan(path, await readFile(join(corpus, path))).map(key),
          );
        }
        actual.sort();

        expect(expected.length).toBeGreaterThan(200);
        expect(actual).toEqual(expected);
      },
      300_000,
    );
  }
});
