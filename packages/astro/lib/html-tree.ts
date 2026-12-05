/**
 * Pages drawn as hast trees (ADR-053): the report pages a Git project's
 * build and a store project's publisher draw alike. `h` takes children one
 * array deep; a page's markup nests conditions and lists, so these take
 * them at any depth and leave out what a condition did not draw.
 */
import type { Element, ElementContent } from 'hast';
import { h, type Properties } from 'hastscript';

export type Child =
  ElementContent | string | null | undefined | readonly Child[];

function flat(children: readonly Child[]): (ElementContent | string)[] {
  return children.flatMap((child) =>
    child === null || child === undefined
      ? []
      : Array.isArray(child)
        ? flat(child as readonly Child[])
        : [child as ElementContent | string],
  );
}

const NODE_TYPES: ReadonlySet<unknown> = new Set([
  'element',
  'text',
  'comment',
]);

/**
 * An element, as `h` makes one, whose children may nest to any depth and
 * leave out what a condition did not draw. Its second argument is its
 * properties unless it is a node: a button's `type` is a property.
 */
export function e(
  selector: string,
  first?: Properties | Child,
  ...rest: Child[]
): Element {
  const props =
    typeof first === 'object' &&
    first !== null &&
    !Array.isArray(first) &&
    !NODE_TYPES.has((first as { type?: unknown }).type)
      ? (first as Properties)
      : undefined;
  return h(
    selector,
    props ?? {},
    flat(props ? rest : [first as Child, ...rest]),
  );
}
