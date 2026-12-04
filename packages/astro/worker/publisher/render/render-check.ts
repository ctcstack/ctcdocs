/**
 * One document the renderer's tests render in Node and in `workerd`, which
 * must give the same bytes: headings, an aside, a table, a permanent link,
 * an external link, a stored image, and code blocks in a few languages.
 */
import { documentRenderer } from './render.js';

export const RENDER_CHECK = [
  '## Getting started',
  '',
  'See [the API](/d/api001/) and [the status page](https://status.example.invalid/).',
  '',
  ':::caution[Mind the gap]',
  'Ratio 3:4, *always*.',
  ':::',
  '',
  '| Name | Value |',
  '| ---- | ----- |',
  '| a    | 1     |',
  '',
  '![A swatch](files/doc-a/0123abcd.png)',
  '',
  '### Code',
  '',
  '```ts',
  'const answer: number = 42;',
  '```',
  '',
  '```bash',
  'pnpm sync --full',
  '```',
  '',
  '```json',
  '{ "a": [1, true, null] }',
  '```',
  '',
].join('\n');

/** The parts the check's document renders to. */
export async function renderCheck(markdown: string): Promise<string> {
  const renderer = await documentRenderer({
    hostnames: ['docs.example.com'],
    fileAddress: (key) => `/${key}`,
  });
  const rendered = await renderer.render({
    markdown,
    title: 'Check',
    description: 'A document of every kind of block.',
    redirects: { '/d/api001/': '/reference/api/' },
  });
  return rendered.parts;
}
