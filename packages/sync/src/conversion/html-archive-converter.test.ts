import { readFile } from 'node:fs/promises';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ExtractedZipEntry } from '../archive/safe-zip.js';
import {
  gridPng,
  gridPositions,
  gridRectangle,
} from '../test-support/png-fixture.js';
import { parseMarkdown } from '../markdown/parse-markdown.js';
import {
  convertHtmlArchive,
  HtmlArchiveConversionError,
} from './html-archive-converter.js';

const htmlFixtureDirectory = new URL('../../fixtures/html/', import.meta.url);
const svgFixtureDirectory = new URL('../../fixtures/svg/', import.meta.url);
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

async function fixtureEntries(
  name: string,
  assets: readonly ExtractedZipEntry[] = [],
): Promise<ExtractedZipEntry[]> {
  return [
    {
      path: 'document.html',
      bytes: await readFile(new URL(name, htmlFixtureDirectory)),
    },
    ...assets,
  ];
}

const options = {
  documentId: 'synthetic-document',
  documentTitle: 'Synthetic document',
};

describe('HTML archive conversion', () => {
  it('deduplicates identical images and emits stable local references', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('duplicate-image.html', [
        { path: 'images/image1.png', bytes: pixel },
      ]),
      options,
    );

    expect(result.assets).toHaveLength(1);
    expect(result.assets[0]).toMatchObject({
      markdownPath:
        '../../../assets/generated/synthetic-document/image-001.png',
      mimeType: 'image/png',
      repositoryPath: 'src/assets/generated/synthetic-document/image-001.png',
    });
    expect(
      result.body.match(
        /\.\.\/\.\.\/\.\.\/assets\/generated\/synthetic-document\/image-001\.png/gu,
      ),
    ).toHaveLength(2);
  });

  it('publishes an image without alt text with an empty alt, and counts it', async () => {
    const assets = [{ path: 'images/image1.png', bytes: pixel }];
    const result = convertHtmlArchive(
      await fixtureEntries('image-descriptions.html', assets),
      options,
    );
    const image = '../../../assets/generated/synthetic-document/image-001.png';

    // Blank, whitespace, missing, and inside a table; the removed one is not.
    expect(result.undescribedImages).toBe(4);
    expect(result.body).toContain(`![Synthetic pixel, described](${image})`);
    expect(result.body.split(`![](${image})`)).toHaveLength(4);
    expect(result.body).toContain(`<img alt="" src="${image}">`);
    expect(result.body).not.toContain('Synthetic document');
    expect(result.warnings).toContain('removed_unsafe_image');

    const described = convertHtmlArchive(
      await fixtureEntries('duplicate-image.html', assets),
      options,
    );
    expect(described.undescribedImages).toBe(0);
  });

  it('takes the title of an image as its alt text when it has no other', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('google-image-export.html', [
        { path: 'images/image1.png', bytes: pixel },
      ]),
      options,
    );
    const image = '../../../assets/generated/synthetic-document/image-001.png';

    expect(result.body).toContain(
      `![Synthetic chart, described](${image} "Synthetic title")`,
    );
    // The title is the description, said once.
    expect(result.body).toContain(`![Synthetic title only](${image})\n`);
    expect(result.body).toContain(`\n![](${image})\n`);
    // A blank title is not carried into the page.
    expect(result.body).toContain(`<img alt="" src="${image}">`);
    expect(result.undescribedImages).toBe(2);
  });

  it('publishes an image cropped in Google Docs as Docs shows it', async () => {
    const grid = gridPng(64, 32);
    const result = convertHtmlArchive(
      await fixtureEntries('google-image-crop.html', [
        { path: 'images/image1.png', bytes: grid },
        { path: 'images/image2.gif', bytes: Buffer.from('GIF89a synthetic') },
      ]),
      options,
    );
    const image = (index: number) =>
      `../../../assets/generated/synthetic-document/image-00${index}.png`;

    // Two crops, the linked one, the rotated one and the GIF; not the frame
    // in points, which may or may not crop.
    expect(result.croppedImages).toBe(5);
    expect(result.body).toContain(`![Uncropped](${image(1)})`);
    expect(result.body).toContain(`![Not framed](${image(1)})`);
    expect(result.body).toContain(
      `![Cropped at the right and the bottom](${image(2)})`,
    );
    expect(result.body).toContain(`![Cropped at the top](${image(3)})`);
    // Found through its link, and the same bytes as the first crop.
    expect(result.body).toContain(
      `[![Cropped and linked](${image(2)})](https://example.invalid/linked)`,
    );
    expect(result.body).toContain(`![Framed in points](${image(1)})`);
    expect(result.assets).toHaveLength(4);
    expect(result.assets[0]?.bytes).toEqual(grid);
    // 427 of 624 and 258 of 333 CSS pixels of a 64 by 32 file.
    expect(gridPositions(result.assets[1]?.bytes ?? grid)).toMatchObject({
      width: 43,
      height: 24,
      positions: gridRectangle(0, 0, 43, 24),
    });
    // The frame starts 842 of 2048 CSS pixels down: row 14 of 32.
    expect(gridPositions(result.assets[2]?.bytes ?? grid)).toMatchObject({
      width: 64,
      height: 18,
      positions: gridRectangle(0, 14, 64, 18),
    });

    // A crop the site cannot apply publishes the image as it is, and says so.
    expect(result.body).toContain(`![Cropped and rotated](${image(1)})`);
    expect(result.body).toContain(
      '![Cropped GIF](../../../assets/generated/synthetic-document/image-004.gif)',
    );
    expect(result.assets[3]?.bytes).toEqual(Buffer.from('GIF89a synthetic'));
    expect(result.warnings).toContain('image_crop_not_applied');

    const uncropped = convertHtmlArchive(
      await fixtureEntries('google-image-export.html', [
        { path: 'images/image1.png', bytes: pixel },
      ]),
      options,
    );
    expect(uncropped.croppedImages).toBe(0);

    // A frame the site cannot read is said, not counted as a crop.
    const inPoints = convertHtmlArchive(
      [
        {
          path: 'document.html',
          bytes: Buffer.from(
            '<p><span style="overflow: hidden; width: 300pt; height: 200pt;"><img alt="Framed" src="images/image1.png" style="width: 468pt; height: 250pt;"></span></p>',
          ),
        },
        { path: 'images/image1.png', bytes: grid },
      ],
      options,
    );
    expect(inPoints.croppedImages).toBe(0);
    expect(inPoints.warnings).toContain('image_crop_not_applied');
    expect(inPoints.assets[0]?.bytes).toEqual(grid);
    expect(uncropped.warnings).not.toContain('image_crop_not_applied');
  });

  it('publishes a heading that holds only an image as a paragraph', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('image-heading.html', [
        { path: 'images/image1.png', bytes: pixel },
      ]),
      options,
    );
    const image = '../../../assets/generated/synthetic-document/image-001.png';

    expect(result.body.startsWith(`![](${image})\n`)).toBe(true);
    expect(result.body).toContain(`### Setup ![Gear icon](${image})`);
    // An image says nothing to the summary of the page; the first words do.
    expect(result.description).toBe(
      'A heading style applied to a line that holds only a picture.',
    );
  });

  it('keeps the bold, italic and struck text Google marks with classes', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('google-emphasis.html'),
      options,
    );

    expect(result.body).toBe(
      [
        'Plain, **bold by class**, *italic by class*, ***both***, ~~struck~~, and **bold inline**.',
        '',
        // Spans of one style are one mark, a link included.
        'A **bold phrase in two spans** and a **[bold link](https://example.com/)**.',
        '',
        // The later rule wins; a mark on a space marks nothing; an underline
        // has no Markdown.
        'Overridden weight, **trailing** space, and an underline that is not kept.',
        '',
        // A heading is bold already; its italic is its own.
        '## Heading in bold',
        '',
        '### Heading with *italic*',
        '',
      ].join('\n'),
    );
  });

  it('writes a mark as HTML where Markdown would not read its delimiters', () => {
    const body = (html: string) =>
      convertHtmlArchive(
        [
          {
            path: 'document.html',
            bytes: new TextEncoder().encode(
              `<html><head><style>.b{font-weight:700}.i{font-style:italic}</style></head><body>${html}</body></html>`,
            ),
          },
        ],
        options,
      ).body;

    // Punctuation at the edge of a mark, a letter beyond it.
    expect(body('<p><span class="b">Note:</span><span>text</span></p>')).toBe(
      '<strong>Note:</strong>text\n',
    );
    expect(
      body('<p><span>a</span><span class="b">(x)</span><span>b</span></p>'),
    ).toBe('a<strong>(x)</strong>b\n');
    expect(
      body(
        '<p><span class="i"><a href="https://example.com/">link</a></span><span>s</span></p>',
      ),
    ).toBe('<em>[link](https://example.com/)</em>s\n');
    // A space or punctuation beyond the mark, or a letter inside it, reads.
    expect(
      body('<p><span class="b">Owner: </span><span>Name.</span></p>'),
    ).toBe('**Owner:** Name.\n');
    expect(body('<p><span class="b">Done</span><span>.</span></p>')).toBe(
      '**Done**.\n',
    );
    expect(body('<p><span class="i">word</span><span>s</span></p>')).toBe(
      '*word*s\n',
    );
  });

  it('keeps a mark whose delimiters would run into the next mark', () => {
    const body = (html: string) =>
      convertHtmlArchive(
        [
          {
            path: 'document.html',
            bytes: new TextEncoder().encode(
              `<html><head><style>.b{font-weight:700}.i{font-style:italic}.s{text-decoration:line-through}</style></head><body><p>${html}</p></body></html>`,
            ),
          },
        ],
        options,
      ).body;

    // Punctuation at the edge, and the next mark's asterisks against it:
    // `**Note:***text*` would leave the bold's asterisks as text.
    expect(
      body('<span class="b">Note:</span><span class="i">text</span>'),
    ).toBe('<strong>Note:</strong>*text*\n');
    expect(body('<span class="i">text</span><span class="b">(x)</span>')).toBe(
      '*text*<strong>(x)</strong>\n',
    );
    // Without punctuation at the edge, or beside other delimiters, it reads.
    expect(
      body('<span class="b">bold</span><span class="i">italic</span>'),
    ).toBe('**bold***italic*\n');
    expect(body('<span class="b">a.</span><span class="s">b</span>')).toBe(
      '**a.**~~b~~\n',
    );
    expect(
      body(
        '<span class="b">Note:</span><a href="https://example.com/">link</a>',
      ),
    ).toBe('**Note:**[link](https://example.com/)\n');
  });

  it('preserves a merged table as sanitized HTML', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('merged-table.html'),
      options,
    );

    expect(result.hasComplexTables).toBe(true);
    expect(result.body).toContain('<table>');
    expect(result.body).toContain('colspan="2"');
    expect(result.body).not.toContain('<!doctype');
  });

  it('keeps a merged table from Google as its cells, without their wrappers', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('google-merged-table.html'),
      options,
    );

    expect(result.hasComplexTables).toBe(true);
    // Each cell's paragraph of styled spans is its text; no-break spaces and
    // the default spans of one cell are gone; two paragraphs stay two.
    expect(result.body).toContain(
      [
        '<table><tbody>',
        '<tr><td>Area</td><td colspan="2">Owner and backup</td></tr>',
        '<tr><td rowspan="2">Releases</td><td>Release lead</td>',
        '<td>See the <a href="https://example.com/runbook">runbook</a></td></tr>',
        '<tr><td><p>Deputy</p><p>On call in turn</p></td><td></td></tr>',
        '</tbody></table>',
      ].join(''),
    );
    expect(result.body).not.toMatch(/<span|<p><\/p>|&nbsp;|colspan="1"/u);
    // The same input gives the same bytes.
    expect(
      convertHtmlArchive(
        await fixtureEntries('google-merged-table.html'),
        options,
      ).body,
    ).toBe(result.body);
  });

  it('keeps the spacing of code in a merged table', () => {
    const result = convertHtmlArchive(
      [
        {
          path: 'document.html',
          bytes: new TextEncoder().encode(
            '<table><tr><td colspan="2"><p><span>Run</span></p></td></tr>' +
              '<tr><td><pre>a  b\n  c</pre></td><td><p><code>x  y</code></p></td></tr></table>',
          ),
        },
      ],
      options,
    );

    expect(result.body).toContain('<pre>a  b\n  c</pre>');
    // Inline code keeps its element; HTML collapses its spaces anyway.
    expect(result.body).toMatch(/<td><code>x\s+y<\/code><\/td>/u);
  });

  it('keeps the marks, links and paragraphs of simple table cells', () => {
    const cell = (html: string) => `<td><p class="c0">${html}</p></td>`;
    const result = convertHtmlArchive(
      [
        {
          path: 'document.html',
          bytes: new TextEncoder().encode(
            '<html><head><style>.c1{font-weight:700}.c2{font-style:italic}</style></head><body><table>' +
              `<tr>${cell('<span class="c1">Step</span>')}${cell('<span class="c1">Detail</span>')}</tr>` +
              `<tr>${cell('<span>One</span>')}${cell('<span>Run </span><span class="c2">once</span><span>, see </span><a href="https://example.com/">the guide</a>')}</tr>` +
              `<tr>${cell('<span>Two</span>')}<td><p><span>First line</span></p><p><span>second line</span></p></td></tr>` +
              `<tr>${cell('<span>a | b</span>')}${cell('<span>0 2 * * *</span>')}</tr>` +
              '</table></body></html>',
          ),
        },
      ],
      options,
    );

    expect(result.hasComplexTables).toBe(false);
    const rows = result.body
      .trim()
      .split('\n')
      .map((row) => row.split(/(?<!\\)\|/u).map((part) => part.trim()));
    expect(rows.map((row) => row.slice(1, -1))).toEqual([
      ['**Step**', '**Detail**'],
      [expect.stringMatching(/^-+$/u), expect.stringMatching(/^-+$/u)],
      ['One', 'Run *once*, see [the guide](https://example.com/)'],
      // Two paragraphs of a cell stay two lines.
      ['Two', 'First line<br>second line'],
      // A pipe is escaped so the row keeps its cells; an asterisk is text.
      ['a \\| b', '0 2 \\* \\* \\*'],
    ]);
  });

  it('converts a simple table to GitHub-flavored Markdown', () => {
    const result = convertHtmlArchive(
      [
        {
          path: 'document.html',
          bytes: new TextEncoder().encode(
            '<table><tr><th>A</th><th>B</th></tr><tr><td>one</td><td>two</td></tr></table>',
          ),
        },
      ],
      options,
    );

    expect(result.hasComplexTables).toBe(false);
    expect(result.body).toMatch(/\| A\s+\| B\s+\|/u);
    expect(result.body).toContain('| --- | --- |');
    expect(result.body).toContain('| one | two |');
  });

  it('preserves a table containing media as sanitized HTML', () => {
    const result = convertHtmlArchive(
      [
        {
          path: 'document.html',
          bytes: new TextEncoder().encode(
            '<table><tr><td><img src="images/pixel.png" alt="Pixel"></td></tr></table>',
          ),
        },
        { path: 'images/pixel.png', bytes: pixel },
      ],
      options,
    );

    expect(result.hasComplexTables).toBe(true);
    expect(result.body).toContain('<table>');
    expect(result.body).toContain(
      '../../../assets/generated/synthetic-document/image-001.png',
    );
  });

  it('keeps text that looks like markup as text', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('tag-text.html'),
      options,
    );

    expect(result.body).toBe(
      [
        "Hostile: \\<script>alert('fixture')\\</script> and \\<img src=x onerror=alert('fixture')>.",
        '',
        'Markup named in prose: wrap it in \\<div> and close with \\</div>; a comment is \\<!-- note -->.',
        '',
        'An autolink as text: <https://example.invalid/page?a=1&b=2>, <docs@example.invalid>, not \\<javascript:alert(1)>.',
        '',
        'An autolink with Markdown punctuation: <https://example.invalid/page?utm_source=a_b&term=*x*[1]>.',
        '',
        'An entity as text: \\&lt;b\\&gt; and \\&#60;i\\&#62;.',
        '',
        'Comparisons stay plain: a < b, x<5, 3 < 4 & 5 > 2, R\\&D.',
        '',
      ].join('\n'),
    );
  });

  it('never turns document text into HTML', () => {
    const markup = fc.constantFrom(
      '<',
      '>',
      '&',
      '/',
      '!',
      '?',
      ';',
      '#',
      ' ',
      'a',
      '1',
      '\\',
      '<b>',
      '</b>',
      '<!-- c -->',
      '<https://example.invalid/>',
      '<javascript:run()>',
      '&lt;',
      '&#60;',
      '<img src=x onerror=run()>',
    );
    fc.assert(
      fc.property(fc.string({ unit: markup, maxLength: 12 }), (text) => {
        const escaped = text
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;');
        const { body } = convertHtmlArchive(
          [
            {
              path: 'document.html',
              bytes: Buffer.from(`<html><body><p>${escaped}</p></body></html>`),
            },
          ],
          options,
        );
        const kinds = new Set<string>();
        const walk = (node: { type: string; children?: unknown[] }) => {
          kinds.add(node.type);
          for (const child of node.children ?? []) {
            walk(child as { type: string; children?: unknown[] });
          }
        };
        walk(parseMarkdown(body));
        expect(kinds.has('html')).toBe(false);
      }),
    );
  });

  it('removes active HTML, unsafe URLs, and external images', async () => {
    const result = convertHtmlArchive(
      await fixtureEntries('malicious.html'),
      options,
    );

    expect(result.sanitizedHtml).not.toMatch(
      /<(?:script|iframe|object|form)\b|onload=|onerror=|href="(?:javascript:|data:)/iu,
    );
    expect(result.body).toContain('https://example.invalid/safe');
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        'removed_unsafe_html_attribute',
        'removed_unsafe_image',
        'removed_unsafe_link',
        'removed_unsupported_html',
      ]),
    );
  });

  it('fails closed for missing or unsafe archive assets', async () => {
    const missingAssetEntries = await fixtureEntries('duplicate-image.html');
    expect(() => convertHtmlArchive(missingAssetEntries, options)).toThrow(
      HtmlArchiveConversionError,
    );

    const unsafeSvg = await readFile(
      new URL('malicious.svg', svgFixtureDirectory),
    );
    expect(() =>
      convertHtmlArchive(
        [
          {
            path: 'document.html',
            bytes: new TextEncoder().encode(
              '<p><img src="images/drawing.svg"></p>',
            ),
          },
          { path: 'images/drawing.svg', bytes: unsafeSvg },
        ],
        options,
      ),
    ).toThrow(HtmlArchiveConversionError);
  });

  it('carries Google redirect wrappers through for the link rewriter', async () => {
    const conversion = convertHtmlArchive(
      await fixtureEntries('google-redirect-links.html'),
      {
        documentId: 'doc-links',
        documentTitle: 'Google redirect link fixture',
      },
    );

    /*
     * The archive converter keeps the href Google wrote; unwrapping belongs to
     * the link rewriter, which is the one place that also knows which document
     * identifiers belong to this corpus. What matters here is that the wrapper
     * survives sanitization intact, signature and all, so the rewriter has
     * something to unwrap.
     */
    expect(conversion.body).toContain(
      'https://www.google.com/url?q=https://example.invalid/status',
    );
    expect(conversion.body).toContain(
      'https://www.google.com/url?q=https://docs.google.com/document/d/doc-one/edit',
    );
    expect(conversion.body).toContain('https://example.invalid/plain');
  });

  /*
   * A body of many children is given to Turndown in sections, which must not
   * change a byte: `n` copies of a unit convert to the first copy followed by
   * `n - 1` times what each further copy adds in a short body.
   */
  it.each([
    ['paragraphs', '<p>Paragraph</p>'],
    ['adjacent tables', '<table><tr><td>Cell</td></tr></table>'],
    ['list items directly in the body', 'Text<li>One</li><li>Two</li>'],
    ['headings and rules', '<h2>Heading</h2><hr><pre>code</pre>'],
  ])('converts a long body of %s as a short one', (_, unit) => {
    const body = (copies: number): string =>
      convertHtmlArchive(
        [
          {
            path: 'document.html',
            bytes: Buffer.from(
              `<html><body>${unit.repeat(copies)}</body></html>`,
            ),
          },
        ],
        options,
      ).body;
    const two = body(2);
    const each = body(3).slice(two.length);
    expect(body(3).startsWith(two)).toBe(true);
    expect(body(400)).toBe(two + each.repeat(398));
  });

  it('removes a template with its content, which a browser never shows', () => {
    const result = convertHtmlArchive(
      [
        {
          path: 'document.html',
          bytes: Buffer.from(
            '<html><body><p>Shown</p><template><p onclick="run()">Inert</p>' +
              '<a href="javascript:run()">link</a></template></body></html>',
          ),
        },
      ],
      options,
    );
    expect(result.sanitizedHtml).toBe('<p>Shown</p>');
    expect(result.body).toBe('Shown\n');
    expect(result.warnings).toContain('removed_unsupported_html');
  });
});
