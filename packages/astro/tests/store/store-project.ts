/**
 * The fixture project as a store project (ADR-053), as the store suite's
 * publisher and site Worker both read it: the fixture's configuration in
 * the store mode, with the bucket `fixtures/build-store-project.mjs` gives
 * its production environment.
 */
import fixture from '../../../../fixtures/project/site.config.json';

/** The local bucket the publisher writes and the site Worker reads. */
const STORE_BUCKET = 'fixture-store-production';

export const storeConfiguration = {
  ...fixture,
  content: { mode: 'store' },
  deployment: {
    ...fixture.deployment,
    environments: {
      production: {
        ...fixture.deployment.environments.production,
        bucket: STORE_BUCKET,
      },
    },
  },
};
