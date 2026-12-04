import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  compareOrderedSiblings,
  isLandingTitle,
  type OrderedSibling,
  siblingTier,
} from './navigation.js';

const LANDING_TITLES = ['Overview', 'README'];

const folder = (
  label: string,
  order: number | null = null,
  id = label,
): OrderedSibling => ({ id, kind: 'folder', order, label });
const document = (
  label: string,
  order: number | null = null,
  id = label,
): OrderedSibling => ({ id, kind: 'document', order, label });

const ordered = (siblings: readonly OrderedSibling[]) =>
  [...siblings]
    .sort((left, right) => compareOrderedSiblings(left, right, LANDING_TITLES))
    .map((sibling) => `${sibling.kind}:${sibling.label}`);

describe('compareOrderedSiblings', () => {
  it('puts a landing document first, then the numbered, then the rest with folders first', () => {
    expect(
      ordered([
        document('Zeta'),
        folder('Beta'),
        document('Alpha', 2),
        folder('Gamma', 1),
        document('readme'),
        document('Overview'),
        folder('Alpha'),
      ]),
    ).toEqual([
      'document:Overview',
      'document:readme',
      'folder:Gamma',
      'document:Alpha',
      'folder:Alpha',
      'folder:Beta',
      'document:Zeta',
    ]);
  });

  it('never takes a folder for a landing document', () => {
    expect(siblingTier(folder('Overview'), LANDING_TITLES)).toBe(2);
    expect(siblingTier(document('OVERVIEW'), LANDING_TITLES)).toBe(0);
    expect(siblingTier(document('Overview', 3), LANDING_TITLES)).toBe(1);
  });

  it('breaks a tie by the label, numerically, then by the Drive ID', () => {
    expect(
      ordered([document('Part 10'), document('Part 2'), document('part 1')]),
    ).toEqual(['document:part 1', 'document:Part 2', 'document:Part 10']);
    const [first, second] = [document('Same', 1, 'b'), document('Same', 1, 'a')]
      .sort((left, right) =>
        compareOrderedSiblings(left, right, LANDING_TITLES),
      )
      .map((sibling) => sibling.id);
    expect([first, second]).toEqual(['a', 'b']);
  });

  it('is a total order, whatever order Drive lists the siblings in', () => {
    const sibling = fc.record({
      id: fc.string({ minLength: 1, maxLength: 4 }),
      kind: fc.constantFrom('folder' as const, 'document' as const),
      order: fc.option(fc.integer({ min: 0, max: 5 }), { nil: null }),
      label: fc.constantFrom('Overview', 'readme', 'Alpha', 'alpha', 'Beta 2'),
    });
    fc.assert(
      fc.property(
        fc.uniqueArray(sibling, { selector: (s) => s.id }),
        (list) => {
          const sort = (items: readonly OrderedSibling[]) =>
            [...items]
              .sort((left, right) =>
                compareOrderedSiblings(left, right, LANDING_TITLES),
              )
              .map((item) => item.id);
          expect(sort([...list].reverse())).toEqual(sort(list));
          for (const left of list) {
            expect(compareOrderedSiblings(left, left, LANDING_TITLES)).toBe(0);
            for (const right of list) {
              const forward = Math.sign(
                compareOrderedSiblings(left, right, LANDING_TITLES),
              );
              const backward = Math.sign(
                compareOrderedSiblings(right, left, LANDING_TITLES),
              );
              expect(forward + backward).toBe(0);
            }
          }
        },
      ),
    );
  });
});

describe('isLandingTitle', () => {
  it('matches a landing title whatever its case', () => {
    expect(isLandingTitle('readme', LANDING_TITLES)).toBe(true);
    expect(isLandingTitle('Overviews', LANDING_TITLES)).toBe(false);
  });
});
