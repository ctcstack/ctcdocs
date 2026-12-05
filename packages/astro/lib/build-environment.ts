/**
 * The environment a build is for (ADR-053). A Git project moving to the
 * store keeps one environment's content there first, and that
 * environment's build is a store build: the deploy, the local store site
 * and their checks name it in `CTCDOCS_ENVIRONMENT`. A build that names
 * none, as a project's own checks run, is in the project's mode.
 *
 * The mode is read here once per build; nothing that serves or publishes
 * branches on it.
 */
import {
  contentModeOf,
  type ContentMode,
  type SiteConfiguration,
} from '@ctcstack/ctcdocs-core';

/** The variable that names a build's environment. */
const BUILD_ENVIRONMENT_VARIABLE = 'CTCDOCS_ENVIRONMENT';

/** Where the content of this build's environment is kept. */
export function buildContentMode(
  site: SiteConfiguration,
  environment: string | undefined = process.env[BUILD_ENVIRONMENT_VARIABLE],
): ContentMode {
  return contentModeOf(site, environment === '' ? undefined : environment);
}
