import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  type AccessRules,
  classId,
  deployedAccess,
  driveReader,
  type FolderTree,
  rulesOnChain,
} from './access.js';
import { classSchema } from './schema-parts.js';

const TREE: FolderTree = {
  root: 'root',
  folders: {
    open: { parent: 'root' },
    team: { parent: 'open' },
    deep: { parent: 'team' },
    loose: { parent: 'root' },
  },
};

const ACCESS: AccessRules = {
  admins: ['admins@example.com'],
  rules: [
    { folder: 'open', readers: ['*'] },
    { folder: 'team', readers: ['team@example.com', 'writers@example.com'] },
  ],
};

const TEAM = ['team@example.com', 'writers@example.com'];

describe('classId', () => {
  it('names equal classes alike, whatever order their lists are in', async () => {
    expect(await classId({ rules: ['b', 'a'] })).toBe(
      await classId({ rules: ['a', 'b', 'a'] }),
    );
    expect(await classId({ rules: ['a'] })).toMatch(/^[0-9a-f]{16}$/u);
  });

  it('names a class with held groups apart from one without', async () => {
    const plain = await classId({ rules: ['team'] });
    const held = await classId({ rules: ['team'], held: ['team@example.com'] });
    const none = await classId({ rules: ['team'], held: [] });
    expect(new Set([plain, held, none]).size).toBe(3);
  });

  it('names different rule sets apart', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[a-z]{1,6}$/u), { maxLength: 4 }),
        fc.uniqueArray(fc.stringMatching(/^[a-z]{1,6}$/u), { maxLength: 4 }),
        async (left, right) => {
          const same = [...left].sort().join() === [...right].sort().join();
          expect(
            (await classId({ rules: left })) ===
              (await classId({ rules: right })),
          ).toBe(same);
        },
      ),
    );
  });
});

describe('rulesOnChain', () => {
  const ruled = new Set(['open', 'team']);

  it('lists the ruled folders from a folder up to the root', () => {
    expect(rulesOnChain('deep', TREE, ruled)).toEqual(['open', 'team']);
    expect(rulesOnChain('loose', TREE, ruled)).toEqual([]);
    expect(rulesOnChain('root', TREE, new Set(['root']))).toEqual(['root']);
  });

  it('decides nothing for a chain that loops or leaves the tree', () => {
    const looped: FolderTree = {
      root: 'root',
      folders: { a: { parent: 'b' }, b: { parent: 'a' } },
    };
    expect(rulesOnChain('a', looped, ruled)).toBeUndefined();
    expect(rulesOnChain('missing', TREE, ruled)).toBeUndefined();
    expect(rulesOnChain('__proto__', TREE, ruled)).toBeUndefined();
  });
});

describe('deployedAccess', () => {
  const deployed = deployedAccess(TREE, ACCESS);

  it('gives a class the groups every rule it names gives', () => {
    expect(deployed.readers('open', { rules: ['open'] })).toBe('*');
    expect(deployed.readers('team', { rules: ['open', 'team'] })).toEqual(TEAM);
    expect(deployed.readers('deep', { rules: ['team', 'open'] })).toEqual(TEAM);
  });

  it('admits admins only to a folder without a rule', () => {
    expect(deployed.readers('loose', { rules: [] })).toEqual([]);
  });

  it('admits admins only when the class does not name its place', () => {
    // A class written before a rule was added, removed or moved.
    expect(deployed.readers('team', { rules: ['open'] })).toEqual([]);
    expect(deployed.readers('open', { rules: ['open', 'team'] })).toEqual([]);
    // A map that files a closed document under an open class.
    expect(deployed.readers('loose', { rules: ['open'] })).toEqual([]);
    expect(deployed.readers('team', undefined)).toEqual([]);
  });

  it('admits admins only in a place the tree does not have', () => {
    expect(deployed.readers('missing', { rules: ['open'] })).toEqual([]);
  });

  it('follows the deployed groups of a rule, not the map', () => {
    const narrowed = deployedAccess(TREE, {
      admins: ACCESS.admins,
      rules: [
        { folder: 'open', readers: ['*'] },
        { folder: 'team', readers: ['team@example.com'] },
      ],
    });
    expect(narrowed.readers('team', { rules: ['open', 'team'] })).toEqual([
      'team@example.com',
    ]);
  });

  it('narrows by the groups a waiting move had, and only by named ones', () => {
    expect(
      deployed.readers('team', {
        rules: ['open', 'team'],
        held: ['team@example.com'],
      }),
    ).toEqual(['team@example.com']);
    // Under an open rule, a held group the configuration no longer names
    // admits no one, rather than every member.
    expect(
      deployed.readers('open', {
        rules: ['open'],
        held: ['gone@example.com', 'team@example.com'],
      }),
    ).toEqual(['team@example.com']);
    expect(
      deployed.readers('open', { rules: ['open'], held: ['gone@example.com'] }),
    ).toEqual([]);
  });

  it('never gives a held class more than its rules give', () => {
    expect(
      deployed.readers('team', {
        rules: ['open', 'team'],
        held: ['admins@example.com', 'other@example.com'],
      }),
    ).toEqual([]);
  });

  it('reads every document as every member without an access section', () => {
    const open = deployedAccess(TREE, undefined);
    expect(open.readers('loose', { rules: [] })).toBe('*');
    expect(open.readers('missing', undefined)).toBe('*');
  });
});

describe('deployedAccess from Drive (ADR-059)', () => {
  const drive = deployedAccess(TREE, {
    source: 'drive',
    admins: ['admins@example.com'],
    rules: [],
  });

  it("admits to a document's class its own Drive reader, wherever it sits", () => {
    expect(drive.readers('loose', { rules: [], document: 'abc123' })).toEqual([
      'drive:abc123',
    ]);
    expect(drive.readers('deep', { rules: [], document: 'abc123' })).toEqual([
      'drive:abc123',
    ]);
  });

  it('admits admins only to a class of rules, of held groups, or none', () => {
    expect(drive.readers('open', { rules: ['open'] })).toEqual([]);
    expect(drive.readers('loose', { rules: [] })).toEqual([]);
    expect(
      drive.readers('loose', { rules: [], held: TEAM, document: 'abc123' }),
    ).toEqual([]);
    expect(drive.readers('loose', undefined)).toEqual([]);
  });

  it("admits admins only to a document's class under rules", () => {
    const rules = deployedAccess(TREE, ACCESS);
    expect(rules.readers('open', { rules: [], document: 'abc123' })).toEqual(
      [],
    );
    expect(rules.readers('loose', { rules: [], document: 'abc123' })).toEqual(
      [],
    );
  });

  it('names readers no group address can equal, one per document', async () => {
    expect(driveReader('abc123')).not.toContain('@');
    expect(await classId({ rules: [], document: 'abc123' })).not.toBe(
      await classId({ rules: [], document: 'abc124' }),
    );
  });
});

describe('a class Drive decides, as stored', () => {
  it('names one document and no rule or held group', () => {
    expect(
      classSchema.safeParse({ rules: [], document: 'abc123' }).success,
    ).toBe(true);
    expect(
      classSchema.safeParse({ rules: ['open'], document: 'abc123' }).success,
    ).toBe(false);
    expect(
      classSchema.safeParse({ rules: [], held: TEAM, document: 'abc123' })
        .success,
    ).toBe(false);
    expect(
      classSchema.safeParse({ rules: [], document: 'Doc 1' }).success,
    ).toBe(false);
  });
});
