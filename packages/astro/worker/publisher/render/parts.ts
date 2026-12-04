/**
 * The publisher's renderer of parts (ADR-053): the site's pipeline, as the
 * publish's assembly asks for it.
 *
 * Its version is the platform's release with the code frames' stylesheet:
 * any release may change what the pipeline renders, so a new one renders
 * every document again, and a stylesheet the project's own dependencies
 * changed does too, since the parts must match what the shell links.
 */
import type { PartsRenderer } from '@ctcstack/ctcdocs-sync/publisher';

import platform from '../../../package.json' with { type: 'json' };
import { documentRenderer } from './render.js';

/** The address the site serves a stored file at: its key, from the root. */
const fileAddress = (key: string) => `/${key}`;

/** A renderer of parts for a site with these hostnames. */
export async function partsRenderer(
  hostnames: readonly string[],
): Promise<PartsRenderer> {
  const renderer = await documentRenderer({ hostnames, fileAddress });
  const encoder = new TextEncoder();
  return {
    version: `${platform.version} ec-${renderer.codeStylesheetHash}`,
    async render({ markdown, title, description, links }) {
      const { parts } = await renderer.render({
        markdown,
        title,
        description,
        redirects: links,
      });
      return encoder.encode(parts);
    },
  };
}
