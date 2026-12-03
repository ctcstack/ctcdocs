/**
 * Google Drive as the publisher reads it: the same clients and limits the
 * sync uses, over a token the Worker gets for its own identity.
 */
import type { GoogleAccessTokenProvider } from '../google/auth.js';
import { GoogleDocsClient } from '../google/docs-client.js';
import { GoogleDriveClient } from '../google/drive-client.js';
import { MAX_READ_BYTES } from '../pdf/read-pdf.js';
import type { PublisherDrive } from './run.js';

/** The sync's defaults for retries and for one export's time. */
const MAX_RETRIES = 5;
const TIMEOUT_MILLISECONDS = 60_000;

export function googlePublisherDrive(input: {
  readonly driveId: string;
  readonly rootFolderId: string;
  readonly accessTokenProvider: GoogleAccessTokenProvider;
  readonly fetchImplementation?: typeof fetch;
}): PublisherDrive {
  const common = {
    accessTokenProvider: input.accessTokenProvider,
    maxRetries: MAX_RETRIES,
    timeoutMilliseconds: TIMEOUT_MILLISECONDS,
    ...(input.fetchImplementation
      ? { fetchImplementation: input.fetchImplementation }
      : {}),
  };
  const drive = new GoogleDriveClient({ ...common, driveId: input.driveId });
  return {
    listItems: async () => {
      await drive.validateReadScope(input.rootFolderId);
      return drive.listInventory();
    },
    sources: {
      exporter: drive,
      inspector: new GoogleDocsClient(common),
      downloader: {
        downloadFile: (fileId) => drive.downloadFile(fileId, MAX_READ_BYTES),
      },
    },
  };
}
