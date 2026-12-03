/*
 * The project's configuration. The publisher's Wrangler configuration aliases
 * this name to `site.config.json`, so the Worker is always bundled with the
 * configuration of the project it publishes.
 */
declare module 'ctcdocs-site-configuration' {
  const configuration: unknown;
  export default configuration;
}
