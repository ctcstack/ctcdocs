import type { ContentHealthConfiguration } from '@ctcstack/ctcdocs-core';
import { describe, expect, it } from 'vitest';

import { pageLabels } from './page-labels.js';

const RULES: ContentHealthConfiguration = {
  header: {
    fields: [{ name: 'Status', values: ['Active'] }, { name: 'Owner' }],
    owner: 'Owner',
    status: { field: 'Status', offSite: [], review: [], retired: [] },
  },
  titles: { labels: ['Guide'], separator: '—', dates: false, avoid: [] },
  bankAccounts: false,
};
const PAGE = {
  title: 'Guide — Leave',
  googleDoc: true,
  body: '<!-- Generated. -->\n\nStatus: Active\n\nOwner: Kim\n\nText.\n',
  open: true,
};

describe('what a page says of itself', () => {
  it('is its type, status and owner', () => {
    expect(pageLabels(PAGE, RULES)).toEqual({
      type: 'Guide',
      status: 'Active',
      owner: 'Kim',
    });
  });

  it('is its type alone where not everyone may read it', () => {
    expect(pageLabels({ ...PAGE, open: false }, RULES)).toEqual({
      type: 'Guide',
    });
  });

  it('is its type alone where its text is not its editor’s', () => {
    expect(pageLabels({ ...PAGE, googleDoc: false }, RULES)).toEqual({
      type: 'Guide',
    });
  });
});
