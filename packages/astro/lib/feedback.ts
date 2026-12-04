import { feedbackHref } from '@ctcstack/ctcdocs-core';

import { isPageShell, pageShellValue } from './page-shell';
import { siteConfiguration } from './project';

/**
 * The address where a reader of one page reports a problem, with that page's
 * canonical address filled in, or nothing when the project configures no
 * feedback. Built into the page, so it needs no script and stays the same
 * for every build of the same page.
 */
export function feedbackLinkFor(pathname: string): string | undefined {
  const { feedback, deployment } = siteConfiguration;
  if (!feedback) {
    return undefined;
  }
  const base = deployment.environments.production.url;
  if (isPageShell(new URL(pathname, base))) {
    // A store project's shell names no page: the site Worker writes it.
    const token = pageShellValue('feedback-page');
    return feedbackHref(feedback, token)
      .split(encodeURIComponent(token))
      .join(token);
  }
  return feedbackHref(feedback, new URL(pathname, base).href);
}
