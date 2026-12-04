import { describe, expect, it } from 'vitest';

import { PLATFORM_CODE_FRAMES } from '../../../lib/code-frames.js';
import { createOnigurumaEngine } from './shiki-oniguruma.js';
import { bundledThemes } from './shiki-themes.js';

/*
 * The publisher's bundle leaves Shiki's themes and WebAssembly engine out,
 * which holds while the renderer names no theme and highlights with the
 * JavaScript engine; `publisher.workerd.test.ts` renders with them left out.
 */
describe("what the publisher's bundle leaves out of Shiki", () => {
  it('is never asked for while code is highlighted by the JavaScript engine', () => {
    expect(PLATFORM_CODE_FRAMES.shiki.engine).toBe('javascript');
    expect(Object.keys(bundledThemes)).toEqual([]);
    expect(() => createOnigurumaEngine()).toThrow(/JavaScript engine/u);
  });
});
