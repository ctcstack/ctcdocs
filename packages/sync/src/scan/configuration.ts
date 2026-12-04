/**
 * A gitleaks configuration as gitleaks 8.30.1 reads it (`config/config.go`):
 * rules, allowlists, `targetRules`, required rules and `[extend]` over the
 * default configuration.
 *
 * It refuses what it does not follow rather than scan with less: an
 * `[extend] path` or `url`, and a value of the wrong type, which gitleaks might
 * coerce.
 */
import { parse as parseToml } from 'smol-toml';

import { GITLEAKS_DEFAULT_CONFIGURATION } from './gitleaks-default.js';
import { compile, type Pattern } from './regex.js';

export interface Allowlist {
  readonly condition: 'OR' | 'AND';
  /** Whether it names commits, which a file never matches. */
  readonly commits: boolean;
  readonly paths?: Pattern;
  readonly regexes?: Pattern;
  readonly regexTarget: 'secret' | 'match' | 'line';
  /** Lowercased. */
  readonly stopwords: readonly string[];
}

export interface RequiredRule {
  readonly id: string;
  readonly withinLines?: number;
  readonly withinColumns?: number;
}

export interface Rule {
  readonly id: string;
  readonly regex?: Pattern;
  readonly path?: Pattern;
  readonly secretGroup: number;
  readonly entropy: number;
  /** Lowercased. */
  readonly keywords: readonly string[];
  readonly allowlists: readonly Allowlist[];
  readonly required: readonly RequiredRule[];
  readonly skipReport: boolean;
}

export interface ScanConfiguration {
  readonly rules: ReadonlyMap<string, Rule>;
  /** The global allowlists, which hold for every rule. */
  readonly allowlists: readonly Allowlist[];
  /**
   * The paths the project's own top-level allowlists name, targeted or not:
   * the files its configuration tells the scan not to read.
   */
  readonly exemptions: readonly Pattern[];
}

type Table = Readonly<Record<string, unknown>>;

/** A table's keys lowercased, as viper reads them. */
function lowerKeys(value: unknown, where: string): Table {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${where} must be a table.`);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key.toLowerCase(), item]),
  );
}

function optionalString(table: Table, key: string, where: string): string {
  const value = table[key];
  if (value === undefined) {
    return '';
  }
  if (typeof value !== 'string') {
    throw new Error(`${where}: |${key}| must be a string.`);
  }
  return value;
}

function strings(table: Table, key: string, where: string): string[] {
  const value = table[key];
  if (value === undefined) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === 'string')
  ) {
    throw new Error(`${where}: |${key}| must be a list of strings.`);
  }
  return value as string[];
}

function optionalNumber(
  table: Table,
  key: string,
  where: string,
): number | undefined {
  const value = table[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${where}: |${key}| must be a number.`);
  }
  return value;
}

function integer(table: Table, key: string, where: string): number | undefined {
  const value = optionalNumber(table, key, where);
  if (value !== undefined && !Number.isInteger(value)) {
    throw new Error(`${where}: |${key}| must be a whole number.`);
  }
  return value;
}

function tables(table: Table, key: string, where: string): Table[] {
  const value = table[key];
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${where}: |${key}| must be a list of tables.`);
  }
  return value.map((item, index) =>
    lowerKeys(item, `${where}: |${key}| ${String(index + 1)}`),
  );
}

/** gitleaks joins an allowlist's expressions into one, flags and all. */
function joined(expressions: readonly string[], where: string) {
  return expressions.length === 0
    ? undefined
    : compile(`(?:${expressions.join('|')})`, where);
}

function parseAllowlist(table: Table, where: string): Allowlist {
  const condition = optionalString(table, 'condition', where).toUpperCase();
  const target = optionalString(table, 'regextarget', where);
  if (!['', 'OR', '||', 'AND', '&&'].includes(condition)) {
    throw new Error(`${where}: unknown allowlist |condition|.`);
  }
  if (!['', 'secret', 'match', 'line'].includes(target)) {
    throw new Error(`${where}: unknown allowlist |regexTarget|.`);
  }
  const commits = strings(table, 'commits', where);
  const paths = strings(table, 'paths', where);
  const regexes = strings(table, 'regexes', where);
  const stopwords = strings(table, 'stopwords', where);
  if (commits.length + paths.length + regexes.length + stopwords.length === 0) {
    throw new Error(
      `${where}: an allowlist must contain commits, paths, regexes or stopwords.`,
    );
  }
  for (const expression of [...paths, ...regexes]) {
    compile(expression, where);
  }
  const pathPattern = joined(paths, where);
  const regexPattern = joined(regexes, where);
  return {
    condition: condition === 'AND' || condition === '&&' ? 'AND' : 'OR',
    commits: commits.length > 0,
    ...(pathPattern ? { paths: pathPattern } : {}),
    ...(regexPattern ? { regexes: regexPattern } : {}),
    regexTarget: target === 'match' || target === 'line' ? target : 'secret',
    stopwords: [...new Set(stopwords.map((word) => word.toLowerCase()))],
  };
}

interface Translated {
  rules: Map<string, Rule>;
  allowlists: Allowlist[];
  targeted: Map<string, Allowlist[]>;
  exemptions: Pattern[];
  extend: { useDefault: boolean; disabled: string[] };
}

function parseRule(table: Table, where: string): Rule {
  const id = optionalString(table, 'id', where);
  const named = id === '' ? where : `${where} "${id}"`;
  const regex = optionalString(table, 'regex', named);
  const path = optionalString(table, 'path', named);
  if (table.allowlist !== undefined && table.allowlists !== undefined) {
    throw new Error(
      `${named}: [rules.allowlist] cannot be used alongside [[rules.allowlists]].`,
    );
  }
  const allowlists = [
    ...tables(table, 'allowlists', named),
    ...(table.allowlist === undefined
      ? []
      : [lowerKeys(table.allowlist, `${named}: |allowlist|`)]),
  ].map((allowlist) => parseAllowlist(allowlist, `${named}: allowlist`));
  const required = tables(table, 'required', named).map((entry) => {
    const requiredId = optionalString(entry, 'id', named);
    if (requiredId === '') {
      throw new Error(`${named}: [[rules.required]] rule ID is empty.`);
    }
    const withinLines = integer(entry, 'withinlines', named);
    const withinColumns = integer(entry, 'withincolumns', named);
    return {
      id: requiredId,
      ...(withinLines === undefined ? {} : { withinLines }),
      ...(withinColumns === undefined ? {} : { withinColumns }),
    };
  });
  const skipReport = table.skipreport ?? false;
  if (typeof skipReport !== 'boolean') {
    throw new Error(`${named}: |skipReport| must be true or false.`);
  }
  return {
    id,
    ...(regex === '' ? {} : { regex: compile(regex, named) }),
    ...(path === '' ? {} : { path: compile(path, named) }),
    secretGroup: integer(table, 'secretgroup', named) ?? 0,
    entropy: optionalNumber(table, 'entropy', named) ?? 0,
    keywords: strings(table, 'keywords', named).map((keyword) =>
      keyword.toLowerCase(),
    ),
    allowlists,
    required,
    skipReport,
  };
}

function translate(text: string, name: string): Translated {
  let parsed: unknown;
  try {
    parsed = parseToml(text);
  } catch {
    throw new Error(`${name} is not valid TOML.`);
  }
  const root = lowerKeys(parsed, name);
  const rules = new Map<string, Rule>();
  for (const table of tables(root, 'rules', name)) {
    const rule = parseRule(table, `${name}: rule`);
    rules.set(rule.id, rule);
  }
  for (const rule of rules.values()) {
    for (const required of rule.required) {
      if (!rules.has(required.id)) {
        throw new Error(
          `${name}: rule "${rule.id}" requires rule "${required.id}", which does not exist.`,
        );
      }
    }
  }

  if (root.allowlist !== undefined && root.allowlists !== undefined) {
    throw new Error(
      `${name}: [allowlist] cannot be used alongside [[allowlists]].`,
    );
  }
  const allowlists: Allowlist[] = [];
  const targeted = new Map<string, Allowlist[]>();
  const exemptions: Pattern[] = [];
  for (const table of [
    ...tables(root, 'allowlists', name),
    ...(root.allowlist === undefined
      ? []
      : [lowerKeys(root.allowlist, `${name}: |allowlist|`)]),
  ]) {
    const allowlist = parseAllowlist(table, `${name}: allowlist`);
    const targets = strings(table, 'targetrules', `${name}: allowlist`);
    if (allowlist.paths) {
      exemptions.push(allowlist.paths);
    }
    if (targets.length === 0) {
      allowlists.push(allowlist);
    }
    for (const target of targets) {
      targeted.set(target, [...(targeted.get(target) ?? []), allowlist]);
    }
  }

  const extend =
    root.extend === undefined ? {} : lowerKeys(root.extend, `${name}: extend`);
  if (
    optionalString(extend, 'path', `${name}: extend`) !== '' ||
    optionalString(extend, 'url', `${name}: extend`) !== ''
  ) {
    throw new Error(
      `${name}: [extend] may only use the default configuration (useDefault).`,
    );
  }
  const useDefault = extend.usedefault ?? false;
  if (typeof useDefault !== 'boolean') {
    throw new Error(`${name}: |extend.useDefault| must be true or false.`);
  }
  return {
    rules,
    allowlists,
    targeted,
    exemptions,
    extend: {
      useDefault,
      disabled: strings(extend, 'disabledrules', `${name}: extend`),
    },
  };
}

/** The current configuration's rule laid over the default's, as gitleaks does. */
function overlay(base: Rule, current: Rule): Rule {
  return {
    ...base,
    ...(current.regex ? { regex: current.regex } : {}),
    ...(current.path ? { path: current.path } : {}),
    secretGroup:
      current.secretGroup === 0 ? base.secretGroup : current.secretGroup,
    entropy: current.entropy === 0 ? base.entropy : current.entropy,
    keywords: [...base.keywords, ...current.keywords],
    allowlists: [...base.allowlists, ...current.allowlists],
  };
}

function validate(rule: Rule, groups: (pattern: Pattern) => number): void {
  if (rule.id.trim() === '') {
    throw new Error('A rule has no |id|.');
  }
  if (!rule.regex && !rule.path) {
    throw new Error(`Rule "${rule.id}" has neither |regex| nor |path|.`);
  }
  if (rule.regex && rule.secretGroup > groups(rule.regex)) {
    throw new Error(
      `Rule "${rule.id}" has no group ${String(rule.secretGroup)}.`,
    );
  }
}

let defaults: Translated | undefined;

/** The default configuration, read once: its rules are never changed. */
function defaultConfiguration(): Translated {
  defaults ??= translate(
    GITLEAKS_DEFAULT_CONFIGURATION,
    'The default gitleaks configuration',
  );
  return defaults;
}

/**
 * The configuration gitleaks would scan with, given the project's
 * `.gitleaks.toml`. It throws, naming the rule or table, when gitleaks would
 * refuse the configuration or when this port does not follow it.
 */
export function parseScanConfiguration(text: string): ScanConfiguration {
  const current = translate(text, 'The gitleaks configuration');
  const rules = current.rules;
  const allowlists = [...current.allowlists];
  if (current.extend.useDefault) {
    // The default configuration is read one level down, where gitleaks does
    // not attach its targeted allowlists; it has none.
    const base = defaultConfiguration();
    const disabled = new Set(current.extend.disabled);
    for (const [id, rule] of base.rules) {
      if (disabled.has(id)) {
        continue;
      }
      const mine = rules.get(id);
      rules.set(id, mine ? overlay(rule, mine) : rule);
    }
    allowlists.push(...base.allowlists);
  }
  for (const rule of rules.values()) {
    validate(rule, (pattern) => pattern.groupCount());
  }
  for (const [id, targeted] of current.targeted) {
    const rule = rules.get(id);
    if (!rule) {
      throw new Error(
        `An allowlist targets rule "${id}", which does not exist.`,
      );
    }
    rules.set(id, { ...rule, allowlists: [...rule.allowlists, ...targeted] });
  }
  return { rules, allowlists, exemptions: current.exemptions };
}
