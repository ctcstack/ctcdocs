interface ValidateCliOptions {
  command: 'validate';
}

/*
 * The two commands GitHub Actions runs. They take no options: everything they
 * need is the project they are run in, plus the workflow environment. Each is
 * its own type rather than one type with two command values, because a union
 * member narrows by a discriminant only when it holds a single literal.
 */
interface GeneratedDiffCliOptions {
  command: 'validate:generated-diff';
}

interface SyncSummaryCliOptions {
  command: 'write:sync-summary';
}

/** Scans the files a sync run changed for secrets, before they are committed. */
interface ScanGeneratedDiffCliOptions {
  command: 'scan:generated-diff';
}

interface NotifyFailureCliOptions {
  command: 'notify:failure';
}

/** Prints the paths a sync run may write, which is what the workflow stages. */
interface GeneratedPathsCliOptions {
  command: 'generated-paths';
}

/** Summarizes the title report the last sync wrote (ADR-023). */
interface TitlesCliOptions {
  command: 'titles';
  list: boolean;
}

/**
 * Moves the generated content between the working tree and its R2 bucket
 * (ADR-053). A pull reads through Wrangler and the developer's login unless an
 * endpoint is given; a write needs the publisher's endpoint and the code
 * version of what produced the content.
 */
type ContentCliOptions =
  | { command: 'content:pull'; endpoint?: string }
  | { command: 'content:write'; endpoint: string; codeVersion: string };

interface SyncCliOptions {
  command: 'sync';
  dryRun: boolean;
  fileId?: string;
  full: boolean;
  inventoryOnly: boolean;
  json: boolean;
  reseedSlugFileId?: string;
}

export type CliOptions =
  | GeneratedDiffCliOptions
  | GeneratedPathsCliOptions
  | NotifyFailureCliOptions
  | ScanGeneratedDiffCliOptions
  | SyncSummaryCliOptions
  | ValidateCliOptions
  | TitlesCliOptions
  | ContentCliOptions
  | SyncCliOptions;

export class CliUsageError extends Error {
  override readonly name = 'CliUsageError';
}

function parseContentOptions(flags: readonly string[]): ContentCliOptions {
  const [action, ...rest] = flags;
  const values = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index] ?? '';
    const value = rest[index + 1];
    if (flag !== '--endpoint' && flag !== '--code-version') {
      throw new CliUsageError(`Unknown content option: ${flag}`);
    }
    if (!value || value.startsWith('--')) {
      throw new CliUsageError(`${flag} requires a value.`);
    }
    if (values.has(flag)) {
      throw new CliUsageError(`${flag} may only be provided once.`);
    }
    values.set(flag, value);
  }
  const endpoint = values.get('--endpoint');
  const codeVersion = values.get('--code-version');
  if (action === 'pull') {
    if (codeVersion !== undefined) {
      throw new CliUsageError('content pull does not accept --code-version.');
    }
    return { command: 'content:pull', ...(endpoint ? { endpoint } : {}) };
  }
  if (action === 'write') {
    if (!endpoint || !codeVersion) {
      throw new CliUsageError(
        'content write requires --endpoint and --code-version.',
      );
    }
    return { command: 'content:write', endpoint, codeVersion };
  }
  throw new CliUsageError('Usage: ctcdocs-sync content <pull | write> ...');
}

export function parseCliOptions(arguments_: readonly string[]): CliOptions {
  const [command, ...flags] = arguments_;

  if (command === 'titles') {
    const unknown = flags.filter((flag) => flag !== '--list');
    if (unknown.length > 0) {
      throw new CliUsageError('The titles command accepts only --list.');
    }
    return { command: 'titles', list: flags.includes('--list') };
  }

  if (command === 'validate') {
    if (flags.length > 0) {
      throw new CliUsageError('The validate command does not accept options.');
    }
    return { command: 'validate' };
  }

  if (
    command === 'validate:generated-diff' ||
    command === 'scan:generated-diff' ||
    command === 'write:sync-summary' ||
    command === 'notify:failure' ||
    command === 'generated-paths'
  ) {
    if (flags.length > 0) {
      throw new CliUsageError(
        `The ${command} command does not accept options.`,
      );
    }
    return { command };
  }

  if (command === 'content') {
    return parseContentOptions(flags);
  }

  if (command === 'sync') {
    const normalizedFlags = flags.filter((flag) => flag !== '--');
    let fileId: string | undefined;
    let reseedSlugFileId: string | undefined;
    const booleanFlags = new Set<string>();
    for (let index = 0; index < normalizedFlags.length; index += 1) {
      const flag = normalizedFlags[index];
      if (
        flag === '--dry-run' ||
        flag === '--full' ||
        flag === '--inventory-only' ||
        flag === '--json'
      ) {
        booleanFlags.add(flag);
        continue;
      }
      if (flag === '--file' || flag === '--reseed-slug') {
        const value = normalizedFlags[index + 1];
        if (
          !value ||
          value.startsWith('--') ||
          !/^[A-Za-z0-9_-]+$/u.test(value)
        ) {
          throw new CliUsageError(`${flag} requires a valid Google file ID.`);
        }
        if (flag === '--file') {
          if (fileId) {
            throw new CliUsageError('--file may only be provided once.');
          }
          fileId = value;
        } else {
          if (reseedSlugFileId) {
            throw new CliUsageError('--reseed-slug may only be provided once.');
          }
          reseedSlugFileId = value;
        }
        index += 1;
        continue;
      }
      throw new CliUsageError(`Unknown sync option: ${flag}`);
    }
    const inventoryOnly = booleanFlags.has('--inventory-only');
    if (inventoryOnly && !booleanFlags.has('--dry-run')) {
      throw new CliUsageError('--inventory-only requires --dry-run.');
    }
    if (
      inventoryOnly &&
      (booleanFlags.has('--full') || fileId || reseedSlugFileId)
    ) {
      throw new CliUsageError(
        '--inventory-only cannot be combined with an export option.',
      );
    }
    if (fileId && reseedSlugFileId) {
      throw new CliUsageError('--file and --reseed-slug cannot be combined.');
    }
    if (booleanFlags.has('--full') && (fileId || reseedSlugFileId)) {
      throw new CliUsageError(
        '--full cannot be combined with a targeted export option.',
      );
    }
    return {
      command: 'sync',
      dryRun: booleanFlags.has('--dry-run'),
      ...(fileId ? { fileId } : {}),
      full: booleanFlags.has('--full'),
      inventoryOnly,
      json: booleanFlags.has('--json'),
      ...(reseedSlugFileId ? { reseedSlugFileId } : {}),
    };
  }

  throw new CliUsageError(
    'Usage: ctcdocs-sync <sync [--dry-run] [--inventory-only] [--full] [--file <id>] [--reseed-slug <id>] [--json] | content pull [--endpoint <url>] | content write --endpoint <url> --code-version <version> | validate | validate:generated-diff | scan:generated-diff | write:sync-summary | notify:failure | generated-paths>',
  );
}
