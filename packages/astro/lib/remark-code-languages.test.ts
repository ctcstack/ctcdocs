import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { describe, expect, it } from 'vitest';

import { remarkCodeLanguages } from './remark-code-languages.js';

const languages = (markdown: string) => {
  const tree = unified().use(remarkParse).parse(markdown);
  remarkCodeLanguages()(tree);
  return tree.children.map((node) =>
    node.type === 'code' ? [node.lang, node.meta, node.value] : node.type,
  );
};

describe('remarkCodeLanguages', () => {
  it('keeps a language the platform highlights, by any of its names', () => {
    expect(
      languages('```sql\nselect 1;\n```\n\n```ts title="a.ts"\nlet a;\n```\n'),
    ).toEqual([
      ['sql', null, 'select 1;'],
      ['ts', 'title="a.ts"', 'let a;'],
    ]);
  });

  it('keeps plain text and a block with no language as they are', () => {
    expect(languages('```text\na\n```\n\n```\nb\n```\n')).toEqual([
      ['text', null, 'a'],
      [null, null, 'b'],
    ]);
  });

  it('shows any other language as plain text, and keeps the rest of the fence', () => {
    expect(
      languages(
        '```cobol title="old"\nDISPLAY.\n```\n\n```constructor\nx\n```\n\n```SQL\ny\n```\n',
      ),
    ).toEqual([
      [null, 'title="old"', 'DISPLAY.'],
      [null, null, 'x'],
      [null, null, 'y'],
    ]);
  });
});
