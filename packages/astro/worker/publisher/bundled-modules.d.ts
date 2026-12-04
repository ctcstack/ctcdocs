/*
 * The project's configuration. The publisher's Wrangler configuration aliases
 * this name to `site.config.json`, so the Worker is always bundled with the
 * configuration of the project it publishes.
 */
declare module 'ctcdocs-site-configuration' {
  const configuration: unknown;
  export default configuration;
}

/*
 * The project's `.gitleaks.toml` and `.gitleaksignore`. The publisher's
 * Wrangler configuration aliases these names to the two files, which the
 * Worker imports as text (`with { type: 'text' }`), so the secret scan reads
 * the project's own rules and fingerprints.
 */
declare module 'ctcdocs-gitleaks-configuration' {
  const text: string;
  export default text;
}

declare module 'ctcdocs-gitleaks-ignore' {
  const text: string;
  export default text;
}
