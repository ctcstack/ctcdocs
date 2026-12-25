import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
  describeMarkdown,
  MarkdownNormalizationError,
  normalizeMarkdown,
} from './normalize-markdown.js';

const fixturePath = new URL(
  '../../fixtures/markdown/basic.md',
  import.meta.url,
);

describe('Markdown normalization', () => {
  it('removes a matching first H1, demotes other H1s, and is idempotent', async () => {
    const input = await readFile(fixturePath);
    const first = normalizeMarkdown(input, 'Architecture');
    const second = normalizeMarkdown(first.body, 'Architecture');

    expect(first.body).not.toContain('# 01 - Architecture');
    expect(first.body).toContain('## Operational notes');
    expect(first.body).toContain('- first');
    expect(first.body).toContain('* second');
    expect(first.body).toContain('```text\nline with *literal* _content_\n```');
    expect(first.description).toBe(
      'This is a sanitized introductory paragraph with a safe link.',
    );
    expect(second.body).toBe(first.body);
    expect(second.description).toBe(first.description);
    // The first pass drops the copy of the title; the second has none left.
    expect(first.removedTitleHeading).toBe(true);
    expect(second.removedTitleHeading).toBe(false);
  });

  it('demotes a non-matching leading H1 and accepts safe relative URLs', () => {
    const result = normalizeMarkdown(
      '# Different\n\n[Local](../guide)\n',
      'Expected',
    );
    expect(result.body).toBe('## Different\n\n[Local](../guide)\n');
  });

  it('drops bold that covers a whole heading, and keeps bold on part of one', () => {
    const result = normalizeMarkdown(
      [
        '## **Team rules**',
        '',
        '### **1. Leadership** ',
        '',
        '### **Part 1:** **Overview**',
        '',
        '### Who **owns** what',
        '',
        '#### *Notes*',
        '',
      ].join('\n'),
      'Handbook',
    );
    expect(result.body).toBe(
      [
        '## Team rules',
        '',
        '### 1. Leadership',
        '',
        '### Part 1: Overview',
        '',
        '### Who **owns** what',
        '',
        '#### *Notes*',
        '',
      ].join('\n'),
    );
  });

  it('returns no description for empty content and truncates long paragraphs', () => {
    expect(normalizeMarkdown('', 'Empty')).toEqual({
      body: '',
      warnings: [],
      removedTitleHeading: false,
    });
    const result = normalizeMarkdown(`${'word '.repeat(60)}\n`, 'Long');
    expect(result.description?.endsWith('…')).toBe(true);
    expect(result.description?.length).toBeLessThanOrEqual(201);
  });

  it.each<[string, string, string | undefined]>([
    [
      'the paragraph after the header, past a line the project does not list',
      '**Type:** Guide\n\n**Status:** Active\n\nLast edits: 2 May 2026\n\n## Purpose\n\nHow to ask for time off.\n',
      'How to ask for time off.',
    ],
    [
      'the paragraph after a header in a table',
      '| Type | Guide |\n| --- | --- |\n| Status | Active |\n\nHow to ask for time off.\n',
      'How to ask for time off.',
    ],
    [
      'a sentence that has a colon',
      'Type: Guide\n\nGoal: explain how to ask for time off, who approves it and by when.\n',
      'Goal: explain how to ask for time off, who approves it and by when.',
    ],
    [
      'the paragraph before a header nothing follows',
      'How to ask for time off.\n\nType: Guide\n',
      'How to ask for time off.',
    ],
    [
      'a short sentence with a colon',
      'Type: Guide\n\nPurpose: how to ask for time off.\n\nMore.\n',
      'Purpose: how to ask for time off.',
    ],
    [
      'what a document is for, without a full stop',
      'Type: Guide\n\nPurpose: how we refund customers\n\nMore.\n',
      'Purpose: how we refund customers',
    ],
    [
      'a sentence that tells a time',
      'Type: Guide\n\nWe meet daily at 10:30 in room 5\n\nMore.\n',
      'We meet daily at 10:30 in room 5',
    ],
    [
      'text right under the header, in the same paragraph',
      'Type: Guide\\\nStatus: Active\\\nThis guide explains\\\nhow to ask.\n\nMore.\n',
      'This guide explains how to ask.',
    ],
    [
      'the text after a header a rule and a picture stand in',
      'Type: Guide\n\n---\n\n![Logo](logo.png)\n\nStatus: Active\n\nHow to ask.\n',
      'How to ask.',
    ],
    [
      'the first paragraph where only a later section names the fields',
      'How to ask for access.\n\n## The form\n\n- Type: the request\n\nSend it.\n',
      'How to ask for access.',
    ],
    ['nothing of a document that is its header', 'Type: Guide\n', undefined],
    [
      'the first paragraph of a document without a header',
      'How to ask: write to the team.\n\nMore.\n',
      'How to ask: write to the team.',
    ],
  ])('describes a document by %s', (_case, body, description) => {
    expect(describeMarkdown(body, [{ name: 'Type' }, { name: 'Status' }])).toBe(
      description,
    );
  });

  it('takes the first paragraph where the project names no header', () => {
    expect(describeMarkdown('Type: Guide\n\nHow to ask.\n')).toBe(
      'Type: Guide',
    );
  });

  it('restores escaped code from a Google Docs export end to end', async () => {
    const input = await readFile(
      new URL('../../fixtures/markdown/google-code.md', import.meta.url),
      'utf8',
    );
    const first = normalizeMarkdown(input, 'Deployment notes');
    const second = normalizeMarkdown(first.body, 'Deployment notes');

    expect(first.body).toContain(
      '```ts\nconst value = "<unsafe>";\n  console.log(value);\n```',
    );
    expect(first.body).toContain(
      '```mermaid\nflowchart LR\n  Drive --> Markdown\n```',
    );
    expect(first.body).toContain('run `pnpm verify` before');
    expect(first.warnings).toEqual(['unterminated_code_fence']);
    expect(second.body).toBe(first.body);
  });

  it.each([
    ['<script>alert(1)</script>', 'unsupported_html'],
    ['![image](https://example.com/a.png)', 'unsupported_image'],
    ['[unsafe](javascript:alert(1))', 'unsafe_url'],
    ['[unsafe](//example.com/path)', 'unsafe_url'],
  ])('rejects unsupported or unsafe input', (input, issue) => {
    try {
      normalizeMarkdown(input, 'Title');
      expect.unreachable('Expected normalization to fail');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(MarkdownNormalizationError);
      expect((error as MarkdownNormalizationError).issues).toContainEqual({
        code: issue,
      });
    }
  });

  it('only permits generated local images in HTML fallback output', () => {
    expect(
      normalizeMarkdown(
        '![safe](../../../assets/generated/document/image-001.png)\n',
        'Title',
        { allowImages: true },
      ).body,
    ).toContain('../../../assets/generated/document/image-001.png');
    expect(() =>
      normalizeMarkdown('![unsafe](https://example.com/image.png)\n', 'Title', {
        allowImages: true,
      }),
    ).toThrow(MarkdownNormalizationError);
  });

  it('permits only the images a caller names, where it names them', () => {
    const key = `files/document/${'a'.repeat(64)}.png`;
    const isImageUrl = (url: string) => url === key;
    expect(
      normalizeMarkdown(`![safe](${key})\n`, 'Title', {
        allowImages: true,
        isImageUrl,
      }).body,
    ).toContain(key);
    for (const unsafe of [
      `files/other/${'a'.repeat(64)}.png`,
      '../../../assets/generated/document/image-001.png',
    ]) {
      expect(
        () =>
          normalizeMarkdown(`![unsafe](${unsafe})\n`, 'Title', {
            allowImages: true,
            isImageUrl,
          }),
        unsafe,
      ).toThrow(MarkdownNormalizationError);
    }
    expect(() =>
      normalizeMarkdown(`![safe](${key})\n`, 'Title', { isImageUrl }),
    ).toThrow(MarkdownNormalizationError);
    expect(() =>
      normalizeMarkdown(`![safe](${key})\n`, 'Title', { allowImages: true }),
    ).toThrow(MarkdownNormalizationError);
  });
});
