/**
 * The renderer against the site's build (ADR-053): each of the fixture's
 * Google Docs, rendered from its Markdown, must give the body the built page
 * shows, and the code frames must expect the stylesheet the build links.
 *
 * It reads the fixture's build, so it runs after it: `pnpm fixtures:render`.
 * A built body differs from a part only where the build adds what a part
 * leaves to the shell: the frames' stylesheet and script, and Astro's image
 * pipeline.
 */
import { readdirSync, readFileSync } from 'node:fs';

import type { Element, ElementContent, Root } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { select } from 'hast-util-select';
import { toHtml } from 'hast-util-to-html';
import { parseSiteConfiguration } from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import { documentRenderer } from './render.js';

const project = new URL('../../../../../fixtures/project/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, project), 'utf8');

const { deployment } = parseSiteConfiguration(
  JSON.parse(read('site.config.json')) as unknown,
);
const redirects = Object.fromEntries(
  [
    ...read('src/generated/redirects.ts').matchAll(/"([^"]+)": "([^"]+)"/gu),
  ].map((match) => [match[1] ?? '', match[2] ?? '']),
);

interface Page {
  readonly name: string;
  readonly slug: string;
  readonly title: string;
  readonly body: string;
}

/** The fixture's Google Docs, with their slug and body. */
function documents(): Page[] {
  const directory = 'src/content/docs/_generated/';
  return readdirSync(new URL(directory, project))
    .filter((name) => name.startsWith('doc-'))
    .sort()
    .map((name) => {
      const text = read(`${directory}${name}`);
      const end = text.indexOf('\n---\n', 4);
      const frontmatter = text.slice(4, end);
      const field = (key: string) =>
        JSON.parse(
          new RegExp(`^"${key}": (.+)$`, 'mu').exec(frontmatter)?.[1] ?? '""',
        ) as string;
      return {
        name,
        slug: field('slug'),
        title: field('title'),
        body: text.slice(end + 5),
      };
    });
}

/** The children of the built page's Markdown content. */
function builtBody(slug: string): Root {
  const page = fromHtml(read(`dist/${slug}/index.html`));
  const content = select('.sl-markdown-content', page);
  if (!content) {
    throw new Error(`The built page ${slug} has no Markdown content.`);
  }
  return { type: 'root', children: content.children };
}

/** What the build adds that a part leaves to the shell, and comments. */
function comparable(tree: Root): string {
  const strip = (children: ElementContent[]): ElementContent[] =>
    children
      .filter(
        (child) =>
          child.type !== 'comment' &&
          !(
            child.type === 'element' &&
            ['link', 'script', 'style'].includes(child.tagName)
          ),
      )
      .map((child) => {
        if (child.type !== 'element') {
          return child;
        }
        // Astro's image pipeline resizes and renames an image; a part
        // shows it as stored. What the reader is told about it must match.
        if (child.tagName === 'img') {
          return { ...child, properties: { alt: child.properties.alt } };
        }
        return { ...child, children: strip(child.children) } satisfies Element;
      });
  return toHtml({
    type: 'root',
    children: strip(tree.children as ElementContent[]),
  })
    .replace(/\n+/gu, '\n')
    .trim();
}

describe('the renderer against the fixture build', async () => {
  const renderer = await documentRenderer({
    hostnames: Object.values(deployment.environments).map(
      (environment) => environment.hostname,
    ),
    fileAddress: (key) => `/${key}`,
  });

  it('expects the code frames stylesheet the build links', () => {
    const linked = /\/_astro\/ec\.([a-z0-9]+)\.css/u.exec(
      read('dist/handbook/tables-and-code/index.html'),
    )?.[1];

    expect(renderer.codeStylesheetHash).toBe(linked);
  });

  for (const page of documents()) {
    it(`renders ${page.name} as the build does`, async () => {
      const rendered = await renderer.render({
        markdown: page.body,
        title: page.title,
        redirects,
      });

      expect(comparable(fromHtml(rendered.main, { fragment: true }))).toBe(
        comparable(builtBody(page.slug)),
      );
    });
  }
});
