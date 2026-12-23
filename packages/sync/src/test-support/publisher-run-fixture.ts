/**
 * A synthetic Drive for the publisher's run tests, in Node and in `workerd`.
 * A case is plain JSON, so a test can send it to a Worker: the listings
 * Drive answers in turn, and the Markdown each document exports.
 */
import type { DriveItem } from '../google/drive-types.js';
import { GoogleApiError } from '../google/google-api-error.js';
import type { PublisherDrive, PublisherSettings } from '../publisher/run.js';
import type { PublisherScanFiles } from '../publisher/scan.js';
import { ACCESS } from './assemble-fixture.js';
import { createXlsxFixture, type XlsxFixture } from './create-xlsx-fixture.js';
import { BASE } from './store-plan-fixture.js';

export interface PublishCase {
  /** What each listing answers, in turn; the last one answers from then on. */
  readonly listings: readonly (readonly DriveItem[])[];
  /** Each document's exported Markdown, by file ID. */
  readonly texts: Readonly<Record<string, string>>;
  /** Documents whose export Google refuses as too large. */
  readonly tooLarge?: readonly string[];
  /** The lines a document opens with in Google Docs, by file ID. */
  readonly openings?: Readonly<Record<string, readonly string[]>>;
  /** Each Google Sheet's workbook, by file ID. */
  readonly sheets?: Readonly<Record<string, XlsxFixture>>;
}

export const SETTINGS: PublisherSettings = {
  driveId: 'drive',
  rootFolderId: 'root',
  ignoredFolderIds: [],
  access: ACCESS,
  navigation: {
    addresses: 'follow-names',
    sectionIndexPages: true,
    nameScripts: null,
  },
  siteOrigins: ['https://docs.example.com'],
  notes: {
    largeImageMegabytes: 2,
    largeDocumentCharacters: 40_000,
    fetchCharacters: 100_000,
    staleAfterMonths: 12,
    staleFolders: [],
  },
  contentHealth: {
    rules: { bankAccounts: false },
    landingTitles: ['Overview'],
  },
};

/**
 * The default rules and one made up, which finds `zebra-` and eight
 * letters or digits: a value no real rule takes for a secret.
 */
export const SCAN_FILES: PublisherScanFiles = {
  configuration: [
    '[extend]',
    'useDefault = true',
    '',
    '[[rules]]',
    'id = "zebra"',
    "regex = '''zebra-[a-z0-9]{8}'''",
    'keywords = ["zebra"]',
    '',
  ].join('\n'),
  ignore: '',
};

export const TEXTS: Readonly<Record<string, string>> = {
  'doc-a': '# Alpha\n\nThe first guide.\n',
  'doc-b': '# Beta\n\nFor the team.\n',
  'doc-c': '# Gamma\n\nAt the root.\n',
};

export const BASE_CASE: PublishCase = { listings: [BASE], texts: TEXTS };

/** Drive answering `input`, and the documents it was asked to export. */
export function caseDrive(input: PublishCase): PublisherDrive & {
  readonly exported: string[];
} {
  const exported: string[] = [];
  let listed = 0;
  const encode = (text: string) => new TextEncoder().encode(text);
  return {
    exported,
    listItems: () => {
      const listing =
        input.listings[Math.min(listed, input.listings.length - 1)] ?? [];
      listed += 1;
      return Promise.resolve(listing.map((item) => ({ ...item })));
    },
    sources: {
      exporter: {
        exportMarkdown: (fileId) => {
          exported.push(fileId);
          if (input.tooLarge?.includes(fileId)) {
            return Promise.reject(
              new GoogleApiError(
                'The export is too large.',
                'export_size_limit',
                403,
                'request',
                { fileId },
              ),
            );
          }
          const text = input.texts[fileId];
          return text === undefined
            ? Promise.reject(new Error(`No text for ${fileId}.`))
            : Promise.resolve(encode(text));
        },
        exportXlsx: (fileId) => {
          exported.push(fileId);
          const sheet = input.sheets?.[fileId];
          return sheet === undefined
            ? Promise.reject(new Error(`No sheet for ${fileId}.`))
            : Promise.resolve(createXlsxFixture(sheet));
        },
      },
      inspector: {
        inspectDocument: () =>
          Promise.resolve({
            hasEmbeddedDrawings: false,
            hasImages: false,
            inlineObjectCount: 0,
            positionedObjectCount: 0,
            tabCount: 1,
          }),
        readOpening: (fileId) => {
          const lines = input.openings?.[fileId];
          return lines === undefined
            ? Promise.reject(new Error(`No opening for ${fileId}.`))
            : Promise.resolve(
                lines.map((content) => ({
                  paragraph: { elements: [{ textRun: { content } }] },
                })),
              );
        },
      },
      downloader: {
        downloadFile: (fileId) =>
          Promise.reject(new Error(`No download for ${fileId}.`)),
      },
    },
  };
}

/** Runs each step at once, recording its name. */
export function directSteps(): {
  readonly names: string[];
  do<T>(name: string, run: () => Promise<T>): Promise<T>;
} {
  const names: string[] = [];
  return {
    names,
    do: (name, run) => {
      names.push(name);
      return run();
    },
  };
}
