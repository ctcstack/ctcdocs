/**
 * The gitleaks port's own behaviour, without the binary: what it refuses,
 * how it lays a configuration over the default one, and the details the
 * parity test (`parity.test.ts`) checks against gitleaks itself. The rules
 * here are made up and match words no real secret has.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseScanConfiguration } from './configuration.js';
import { GITLEAKS_VERSION } from './gitleaks-default.js';
import { chunks, gitleaksScanner, parseGitleaksIgnore } from './scanner.js';

const repository = resolve(import.meta.dirname, '../../../..');
const encode = (text: string) => new TextEncoder().encode(text);

/** A rule that finds "zebra-" and eight letters or digits. */
const ZEBRA = `
[[rules]]
id = "zebra"
regex = '''zebra-[a-z0-9]{8}'''
keywords = ["zebra"]
`;

function scan(configuration: string, text: string, path = 'docs/page.md') {
  return gitleaksScanner({ configuration }).scan(path, encode(text));
}

describe('the gitleaks configuration', () => {
  it.each([
    ['an extension by path', '[extend]\npath = "other.toml"\n'],
    ['an extension by URL', '[extend]\nurl = "https://example.test/a.toml"\n'],
    [
      'a value of the wrong type',
      '[[rules]]\nid = "a"\nregex = "a"\nentropy = "3"\n',
    ],
    ['a rule without an expression', '[[rules]]\nid = "a"\n'],
    ['a rule without an ID', '[[rules]]\nregex = "a"\n'],
    [
      'a group the expression lacks',
      '[[rules]]\nid = "a"\nregex = "(a)"\nsecretGroup = 2\n',
    ],
    [
      'an expression that does not compile',
      '[[rules]]\nid = "a"\nregex = "(a"\n',
    ],
    ['an empty allowlist', '[[allowlists]]\ndescription = "nothing"\n'],
    [
      'an unknown condition',
      '[[allowlists]]\ncondition = "XOR"\npaths = ["a"]\n',
    ],
    [
      'an unknown target',
      '[[allowlists]]\nregexTarget = "file"\nregexes = ["a"]\n',
    ],
    [
      'both global allowlist forms',
      '[allowlist]\npaths = ["a"]\n[[allowlists]]\npaths = ["b"]\n',
    ],
    [
      'an allowlist for a missing rule',
      '[[allowlists]]\ntargetRules = ["nobody"]\npaths = ["a"]\n',
    ],
    [
      'a required rule that does not exist',
      '[[rules]]\nid = "a"\nregex = "a"\n[[rules.required]]\nid = "nobody"\n',
    ],
    ['text that is not TOML', '[[rules]\n'],
  ])('refuses %s', (_, text) => {
    expect(() => parseScanConfiguration(text)).toThrow();
  });

  it('reads keys in any case, as gitleaks does', () => {
    const configuration = parseScanConfiguration(
      '[[rules]]\nID = "a"\nRegex = "(b)(c)"\nSECRETGROUP = 2\nKeywords = ["B"]\n',
    );
    const rule = configuration.rules.get('a');
    expect(rule?.secretGroup).toBe(2);
    expect(rule?.keywords).toEqual(['b']);
  });

  it('lays a rule over the default one and leaves out what it disables', () => {
    const configuration = parseScanConfiguration(`
[extend]
useDefault = true
disabledRules = ["generic-api-key"]

[[rules]]
id = "github-pat"
entropy = 1.5
keywords = ["zebra"]
`);
    expect(configuration.rules.has('generic-api-key')).toBe(false);
    const rule = configuration.rules.get('github-pat');
    expect(rule?.entropy).toBe(1.5);
    expect(rule?.regex).toBeDefined();
    expect(rule?.keywords).toContain('ghp_');
    expect(rule?.keywords).toContain('zebra');
    expect(configuration.rules.size).toBeGreaterThan(200);
  });

  it('reads the default and example configurations', async () => {
    const fixture = await readFile(
      resolve(repository, 'fixtures/project/.gitleaks.toml'),
      'utf8',
    );
    const examples = await readFile(
      resolve(repository, 'docs/examples/gitleaks-content-rules.toml'),
      'utf8',
    );
    const configuration = parseScanConfiguration(`${fixture}\n${examples}`);
    expect(configuration.rules.has('ctcdocs-labelled-credential')).toBe(true);
  });

  it('follows the gitleaks release the workflows install', async () => {
    for (const workflow of ['ci.yml', 'project-ci.yml', 'project-sync.yml']) {
      const text = await readFile(
        resolve(repository, '.github/workflows', workflow),
        'utf8',
      );
      const pins = [...text.matchAll(/GITLEAKS_VERSION: (\S+)/gu)].map(
        (match) => match[1],
      );
      expect(pins.length).toBeGreaterThan(0);
      for (const pin of pins) {
        expect(pin).toBe(GITLEAKS_VERSION);
      }
    }
  });
});

describe('the scan', () => {
  it('names the rule and line, and never the secret', () => {
    const findings = scan(ZEBRA, '# Title\n\nThe code is zebra-a1b2c3d4.\n');

    expect(findings).toEqual([
      { ruleId: 'zebra', path: 'docs/page.md', line: 3 },
    ]);
  });

  it('runs a rule only where one of its keywords is', () => {
    const configuration = `
[[rules]]
id = "digits"
regex = '''[0-9]{12}'''
keywords = ["account"]
`;
    expect(scan(configuration, 'Number 123456789012\n')).toEqual([]);
    expect(scan(configuration, 'ACCOUNT 123456789012\n')).toHaveLength(1);
  });

  it('lowercases as Go does when it looks for keywords', () => {
    const configuration = `
[[rules]]
id = "digits"
regex = '''[0-9]{12}'''
keywords = ["kit"]
`;
    expect(scan(configuration, 'K\u0130T 123456789012\n')).toHaveLength(1);
  });

  it('finds an encoded value, on the line it is written on', () => {
    const hidden = btoa('code zebra-a1b2c3d4');
    const percent = [...'zebra-q9w8e7r6']
      .map((character) => `%${character.charCodeAt(0).toString(16)}`)
      .join('');

    const findings = scan(ZEBRA, `one\ntwo ${hidden}\nthree ${percent}\n`);

    expect(findings.map((finding) => finding.line)).toEqual([2, 3]);
  });

  it('measures entropy over UTF-8 bytes, as gitleaks does', () => {
    const configuration = `
[[rules]]
id = "word"
regex = '''key=(\\S{8})'''
entropy = 2.5
`;
    // Eight distinct characters: three bits each, if counted as characters.
    expect(scan(configuration, 'key=abcdefgh\n')).toHaveLength(1);
    // Two bytes each in UTF-8, which halves every frequency's share.
    expect(scan(configuration, 'key=абвгдежз\n')).toEqual([]);
  });

  it('takes the secret from the group the rule names, or the first', () => {
    const configuration = `
[[rules]]
id = "pair"
regex = '''(left|right)=([a-z]{3})([0-9]{3})'''
secretGroup = 3

[[rules.allowlists]]
regexes = ['''^000$''']
`;
    expect(scan(configuration, 'left=abc000\n')).toEqual([]);
    expect(scan(configuration, 'left=abc123\n')).toHaveLength(1);
  });

  it('lets a specific rule win over a generic one on the same line', () => {
    const configuration = `${ZEBRA}
[[rules]]
id = "generic-zebra"
regex = '''zebra-[a-z0-9]{4}'''
`;
    expect(
      scan(configuration, 'zebra-a1b2c3d4\n').map((finding) => finding.ruleId),
    ).toEqual(['zebra']);
  });

  it('exempts what a global, rule or targeted allowlist covers', () => {
    const configuration = `${ZEBRA}
[[allowlists]]
paths = ['''^vendor/''']

[[allowlists]]
targetRules = ["zebra"]
stopwords = ["ZEBRA-TEST"]

[[allowlists]]
targetRules = ["zebra"]
condition = "AND"
paths = ['''\\.txt$''']
regexTarget = "line"
regexes = ['''example''']
`;
    expect(scan(configuration, 'zebra-a1b2c3d4\n', 'vendor/page.md')).toEqual(
      [],
    );
    // A folder the walk meets on the way is exempt, as gitleaks skips it.
    expect(
      scan(
        `${ZEBRA}\n[[allowlists]]\npaths = ['''^vendor$''']\n`,
        'zebra-a1b2c3d4\n',
        'vendor/page.md',
      ),
    ).toEqual([]);
    expect(scan(configuration, 'zebra-testabcd\n')).toEqual([]);
    expect(
      scan(configuration, 'an example zebra-a1b2c3d4\n', 'notes.txt'),
    ).toEqual([]);
    expect(
      scan(configuration, 'an example zebra-a1b2c3d4\n', 'notes.md'),
    ).toHaveLength(1);
  });

  it("tells which files the project's own allowlist paths exempt", () => {
    const scanner = gitleaksScanner({
      configuration: `[extend]\nuseDefault = true\n${ZEBRA}
[[allowlists]]
targetRules = ["zebra"]
paths = ['''^docs/drafts$''']
[[allowlists]]
regexes = ['''example''']
`,
    });

    expect(scanner.exempts('docs/drafts/page.md')).toBe(true);
    expect(scanner.exempts('docs/page.md')).toBe(false);
    // The default rules exempt images, but not for this project alone.
    expect(scanner.exempts('docs/image.png')).toBe(false);
  });

  it('refuses a file without a path, rather than pass it', () => {
    expect(() => scan(ZEBRA, 'zebra-a1b2c3d4\n', '')).toThrow();
  });

  it('reports a rule on the path alone at line 0', () => {
    const configuration = `
[[rules]]
id = "key-file"
path = '''\\.pem$'''
`;
    expect(scan(configuration, 'anything\n', 'keys/server.pem')).toEqual([
      { ruleId: 'key-file', path: 'keys/server.pem', line: 0 },
    ]);
    expect(scan(configuration, '', 'keys/server.pem')).toEqual([]);
  });

  it('reports a rule only with the rules it requires nearby', () => {
    const configuration = `${ZEBRA}
[[rules]]
id = "user"
regex = '''user=[a-z]{4}'''
skipReport = true

[[rules]]
id = "pair"
regex = '''pass=[a-z]{4}'''

[[rules.required]]
id = "user"
withinLines = 1
`;
    expect(scan(configuration, 'user=anna\npass=word\n')).toEqual([
      { ruleId: 'pair', path: 'docs/page.md', line: 2 },
    ]);
    expect(scan(configuration, 'user=anna\n\n\npass=word\n')).toEqual([]);
  });

  it('leaves out what .gitleaksignore lists', () => {
    const scanner = gitleaksScanner({
      configuration: ZEBRA,
      ignore:
        '# reviewed\ndocs\\page.md:zebra:2\nabc123:docs/page.md:zebra:3\n',
    });

    const findings = scanner.scan(
      'docs/page.md',
      encode('zebra-a1b2c3d4\nzebra-e5f6g7h8\nzebra-i9j0k1l2\n'),
    );

    expect(findings.map((finding) => finding.line)).toEqual([1, 3]);
  });

  it('counts lines across the chunks of a long file', () => {
    const filler = `${'1234 5678 '.repeat(9)}\n`.repeat(3000);
    const findings = scan(ZEBRA, `${filler}zebra-a1b2c3d4\n`);

    expect(findings).toEqual([
      { ruleId: 'zebra', path: 'docs/page.md', line: 3001 },
    ]);
  });
});

describe('the chunks gitleaks reads', () => {
  it('runs a chunk on to a blank line, and reads a short one after it', () => {
    const text = `${'a'.repeat(99_990)}bcdefghij\n\nrest of the file`;
    const parts = chunks(encode(text));

    expect(parts.map((part) => part.length)).toEqual([
      100_001,
      text.length - 100_001,
    ]);
  });

  it('stops 25 kB past a chunk without a blank line, and again after', () => {
    // After a chunk that peeked, a read gets what is left of the 4 KiB
    // buffer, and peeks 25 kB in turn.
    const parts = chunks(encode('a'.repeat(300_000)));

    expect(parts.map((part) => part.length)).toEqual([
      125_000,
      ...Array.from({ length: 6 }, () => 28_672),
      2968,
    ]);
  });

  it('reads an empty file as nothing', () => {
    expect(chunks(new Uint8Array(0))).toEqual([]);
  });
});

describe('.gitleaksignore', () => {
  it('normalizes paths and keeps commit entries apart', () => {
    expect(
      parseGitleaksIgnore(
        ' docs\\a.md:rule:3 \n\n# a comment\nabc:docs\\b.md:rule:4\nodd\n',
      ),
    ).toEqual(new Set(['docs/a.md:rule:3', 'abc:docs/b.md:rule:4', 'odd']));
  });
});
