/**
 * `@ctcstack/ctcdocs-sync/probe`: the part of the sync the probe Worker runs
 * (ADR-057). Web-standard only; it must never import from Node.
 */
export {
  fingerprintInventory,
  readDriveFingerprint,
  type DriveFingerprint,
  type DriveScope,
  type ReadDriveFingerprintOptions,
} from './drive-fingerprint.js';
export type { GoogleAccessTokenProvider } from '../google/auth.js';
export { GoogleApiError } from '../google/google-api-error.js';
