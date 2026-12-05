import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import {
  ExpressiveCodeTheme,
  type ExpressiveCodeThemeInput,
} from 'rehype-expressive-code';
import { describe, expect, it } from 'vitest';

import { documentParts } from '../../store/page.js';
import { documentRenderer } from './render.js';
import { RENDER_CHECK, renderCheck } from './render-check.test-support.js';
import { STARLIGHT_ICONS } from '../../../lib/starlight-icons.js';
import { STARLIGHT_PORTED, STARLIGHT_STRINGS } from './starlight.js';
import nightOwlDark from './themes/night-owl-dark.js';
import nightOwlLight from './themes/night-owl-light.js';

const starlightRoot = path.dirname(
  createRequire(import.meta.url).resolve('@astrojs/starlight'),
);
const starlight = (file: string) =>
  readFileSync(path.join(starlightRoot, file), 'utf8');

const renderer = await documentRenderer({
  hostnames: ['docs.example.com'],
  fileAddress: (key) => `/${key}`,
});

const render = (markdown: string, redirects: Record<string, string> = {}) =>
  renderer.render({ markdown, title: 'Alpha', redirects });

describe('the port of Starlight', () => {
  it('follows the installed release, its icons and its strings', () => {
    const manifest = JSON.parse(starlight('package.json')) as {
      version: string;
    };
    expect(manifest.version).toBe(STARLIGHT_PORTED);

    const icons = starlight('components-internals/Icons.ts');
    for (const icon of Object.values(STARLIGHT_ICONS)) {
      expect(icons).toContain(icon);
    }
    const strings = JSON.parse(starlight('translations/en.json')) as Record<
      string,
      string
    >;
    for (const [key, value] of Object.entries(STARLIGHT_STRINGS)) {
      expect(strings[key]).toBe(value);
    }
  });

  it('keeps the bundled code themes as Starlight ships them', () => {
    for (const [name, copy] of [
      ['night-owl-dark', nightOwlDark],
      ['night-owl-light', nightOwlLight],
    ] as const) {
      const installed = ExpressiveCodeTheme.fromJSONString(
        starlight(`integrations/expressive-code/themes/${name}.jsonc`),
      );
      expect(
        new ExpressiveCodeTheme(
          structuredClone(copy) as ExpressiveCodeThemeInput,
        ),
      ).toEqual(installed);
    }
  });
});

describe('a rendered document', () => {
  it('draws an aside, and leaves a colon that is not one as written', async () => {
    const { main } = await render(
      ':::tip[Did you know?]\nIt is *fast*.\n:::\n\nRatio 3:4 and a:b.\n',
    );

    expect(main).toContain(
      '<aside aria-label="Did you know?" class="starlight-aside starlight-aside--tip">',
    );
    expect(main).toContain(
      '<div class="starlight-aside__content"><p>It is <em>fast</em>.</p></div>',
    );
    expect(main).toContain('<p>Ratio 3:4 and a:b.</p>');
  });

  it('shows a stored image at the address the site serves it', async () => {
    const { main } = await render(
      '![A chart](files/doc-a/abc.png)\n\n<img src="files/doc-a/def.png" alt="Raw">\n',
    );

    expect(main).toContain('<img src="/files/doc-a/abc.png" alt="A chart">');
    expect(main).toContain('<img src="/files/doc-a/def.png" alt="Raw">');
  });

  it('leads a permanent link where it is today, or keeps it', async () => {
    const { main } = await render(
      '[Beta](/d/beta01/) and [Gamma](/d/gamma1/)\n',
      { '/d/beta01/': '/handbook/beta/' },
    );

    expect(main).toContain('<a href="/handbook/beta/">Beta</a>');
    expect(main).toContain('<a href="/d/gamma1/">Gamma</a>');
  });

  it('frames code without a stylesheet or script of its own', async () => {
    const { main } = await render('```js\nconst a = 1;\n```\n');

    expect(main).toContain('class="expressive-code"');
    expect(main).not.toMatch(/<(?:link|script|style)\b/u);
  });

  it('shows code in a language it does not highlight as plain text', async () => {
    const { main } = await render('```cobol\nDISPLAY "A".\n```\n');

    expect(main).toContain('class="expressive-code"');
    expect(main).not.toContain('cobol');
    expect(main).toContain('data-language="plaintext"');
  });

  it('keeps of raw HTML only what the converter writes', async () => {
    const { main } = await render(
      [
        'Text <img src=x onerror=alert(1)> and <script>run()</script>.',
        '',
        '<a href="javascript:run()" onclick="run()">A</a> <a href=" JavaScript:run()">B</a>',
        '',
        '<iframe src="https://example.invalid/"></iframe><style>p{}</style><form action="/x"><input></form>',
        '',
        '<template><img src=x onerror=run()></template><svg><a><animate attributeName="href" to="javascript:run()"/><text>S</text></a></svg>',
        '',
        '<p id="forms" style="color:red" data-ctcdocs-rendered="guess">Kept</p><table><tr><td colspan="2" class="x">Cell</td></tr></table>',
        '',
        '<div class="kb-table x" onclick="run()">G</div>',
        '',
        '<a href="/handbook/">C</a> <a href="mailto:a@example.com">D</a> <a href="#one">E</a> <marquee>F</marquee>',
        '',
      ].join('\n'),
    );

    expect(main).not.toMatch(
      /<(?:script|iframe|style|form|template|svg|animate|input|marquee)\b|onerror|onclick|javascript:|style=|id="forms"|class="x"|data-ctcdocs/iu,
    );
    expect(main).toContain('<img src="x">');
    expect(main).toContain('<a>A</a>');
    expect(main).toContain('<p>Kept</p>');
    expect(main).toContain('<td colspan="2">Cell</td>');
    expect(main).toContain('<div class="kb-table">G</div>');
    expect(main).toContain(
      '<a href="/handbook/">C</a> <a href="mailto:a@example.com">D</a> <a href="#one">E</a> F',
    );
  });

  it('drops an unsafe address written in Markdown', async () => {
    const { main } = await render(
      '[A](javascript:run\\(\\)) <javascript:run()> ![B](javascript:run\\(\\)) [C](data:text/html,x) [D](https://example.com/)\n',
    );

    expect(main).not.toMatch(/href="(?:javascript|data):|src="javascript:/iu);
    expect(main).toContain('<a>A</a>');
    expect(main).toContain('<img alt="B">');
    expect(main).toContain('<a>C</a>');
    expect(main).toContain('href="https://example.com/"');
  });

  it('stores its body, contents and head as three inert parts', async () => {
    const rendered = await renderer.render({
      markdown: '## One\n\n### One a\n\n## Two & more\n\n#### Deep\n',
      title: 'Alpha "A" <b>',
      description: 'Plain & short.',
      redirects: {},
    });

    expect(rendered.headings.map(({ depth, slug }) => [depth, slug])).toEqual([
      [2, 'one'],
      [3, 'one-a'],
      [2, 'two--more'],
      [4, 'deep'],
    ]);
    expect(rendered.parts).toBe(
      [
        `<template data-part="main">${rendered.main}</template>`,
        '<template data-part="contents"><ul><li><a href="#one">One</a><ul><li><a href="#one-a">One a</a></li></ul></li><li><a href="#two--more">Two &#x26; more</a></li></ul></template>',
        '<template data-part="head"><meta property="og:title" content="Alpha &#x22;A&#x22; <b>"><meta name="description" content="Plain &#x26; short."><meta property="og:description" content="Plain &#x26; short."></template>',
        '',
      ].join('\n'),
    );
    // The site Worker finds each part where the renderer put it.
    expect(documentParts(rendered.parts)).toEqual({
      main: rendered.main,
      contents:
        '<ul><li><a href="#one">One</a><ul><li><a href="#one-a">One a</a></li></ul></li><li><a href="#two--more">Two &#x26; more</a></li></ul>',
      head: '<meta property="og:title" content="Alpha &#x22;A&#x22; <b>"><meta name="description" content="Plain &#x26; short."><meta property="og:description" content="Plain &#x26; short.">',
    });
  });

  it('leaves no end tag of a template inside a part', async () => {
    const hostile = 'x</template>\n<template data-part="head"><b>';
    const rendered = await renderer.render({
      markdown: `![${hostile}](https://example.com/a.png "${hostile.replace('\n', ' ')}")\n\n[${hostile}](https://example.com/ "${hostile.replace('\n', ' ')}")\n`,
      title: hostile,
      description: hostile,
      redirects: {},
    });

    expect(rendered.parts.match(/<\/template/giu)).toHaveLength(3);
    expect(rendered.parts.endsWith('</template>\n')).toBe(true);
    const parts = documentParts(rendered.parts);
    // Each part is found whole: the hostile text stays inside its own.
    expect(parts?.head.startsWith('<meta property="og:title"')).toBe(true);
    expect(parts?.contents).toBe('');
  });

  it('gives the same bytes for the same input', async () => {
    const markdown =
      '# T\n\n```ts\nlet x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';

    expect((await render(markdown)).parts).toBe((await render(markdown)).parts);
  });
});

describe('the check workerd compares with Node', () => {
  it('highlights each language and resolves its links', async () => {
    const parts = await renderCheck(RENDER_CHECK);

    for (const language of ['ts', 'bash', 'json']) {
      expect(parts).toContain(`data-language="${language}"`);
    }
    expect(parts).toMatch(/style="--0:#[0-9a-f]{6}/iu);
    expect(parts).toContain('href="/reference/api/"');
    expect(parts).toContain('target="_blank"');
    expect(parts).toContain('starlight-aside--caution');
  });
});
