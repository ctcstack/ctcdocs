/**
 * The secret scan, ported from gitleaks so the publisher can run it on each
 * document it publishes (ADR-053).
 */
export { GITLEAKS_VERSION } from './gitleaks-default.js';
export {
  gitleaksScanner,
  type GitleaksScanner,
  parseGitleaksIgnore,
  type SecretFinding,
} from './scanner.js';
