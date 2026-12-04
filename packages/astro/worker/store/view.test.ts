import { describe, expect, it } from 'vitest';

import { ADMINS_CLASS, MEMBERS_CLASS } from '../access-map.js';
import {
  ACCESS,
  ALPHA_IMAGE,
  BETA_PARTS,
  CLASS,
  MD_HASH,
  SHARED_IMAGE,
  SHORT_ID,
  STORE_MAP,
} from './test-support.js';
import { storeView } from './view.js';

const TEAM = `store-${CLASS.team}`;

describe('storeView', () => {
  const view = storeView(STORE_MAP, ACCESS);
  const entry = (path: string) => view.entries.get(path);

  it("decides each document by its class's rules in the deployed configuration", () => {
    expect(entry('/guides/alpha/')).toEqual({
      class: MEMBERS_CLASS,
      target: {
        kind: 'page',
        parts: undefined,
        facts: {
          title: 'Alpha',
          modified: '2026-12-01T10:00:00.000Z',
          address: 'guides/alpha',
          shortId: SHORT_ID.alpha,
          trail: ['Guides'],
        },
      },
    });
    expect(entry('/guides/team/beta/')?.target).toMatchObject({
      parts: BETA_PARTS,
      facts: { trail: ['Guides', 'Team'] },
    });
    expect(entry('/guides/team/beta/')?.class).toBe(TEAM);
    expect(view.classes).toEqual({
      [TEAM]: { id: TEAM, readers: ['team@example.com'] },
    });
    // Its class names the guides rule alone, but it sits under the team's.
    expect(entry('/guides/team/gamma/')?.class).toBe(ADMINS_CLASS);
  });

  it('serves a projection while it carries the hash the map names', () => {
    expect(entry('/guides/team/beta/index.md')).toEqual({
      class: TEAM,
      target: {
        kind: 'markdown',
        key: `md/${SHORT_ID.beta}.md`,
        hash: MD_HASH.beta,
      },
    });
  });

  it('admits a file for any document that shows it', () => {
    expect(entry(`/${SHARED_IMAGE}`)).toEqual({
      class: [MEMBERS_CLASS, TEAM].sort(),
      target: { kind: 'file', key: SHARED_IMAGE },
    });
    expect(entry(`/${ALPHA_IMAGE}`)?.class).toBe(MEMBERS_CLASS);
  });

  it('leads a permanent link and an old address where the document is, under its class', () => {
    expect(entry(`/d/${SHORT_ID.beta}/`)).toEqual({
      class: TEAM,
      target: { kind: 'redirect', location: '/guides/team/beta/' },
    });
    expect(entry('/old/alpha/')).toEqual({
      class: MEMBERS_CLASS,
      target: { kind: 'redirect', location: '/guides/alpha/' },
    });
  });

  it('never lets a redirect take a path a document answers', () => {
    const taken = storeView(
      { ...STORE_MAP, redirects: { 'guides/alpha': SHORT_ID.beta } },
      ACCESS,
    );
    expect(taken.entries.get('/guides/alpha/')?.target.kind).toBe('page');
  });

  it('narrows a document at once when the rule its class names is gone', () => {
    const narrowed = storeView(STORE_MAP, {
      ...ACCESS,
      rules: [{ folder: 'guides', readers: ['*'] }],
    });
    // The team rule is gone: its documents no longer match their place.
    expect(narrowed.entries.get('/guides/team/beta/')?.class).toBe(
      ADMINS_CLASS,
    );
    expect(narrowed.classes).toEqual({});
  });

  it('opens every document to every member without an access section', () => {
    const open = storeView(STORE_MAP, undefined);
    expect(
      [...open.entries.values()].every(
        (found) => found.class === MEMBERS_CLASS,
      ),
    ).toBe(true);
  });
});
