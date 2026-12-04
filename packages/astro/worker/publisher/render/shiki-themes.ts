/**
 * Shiki's `shiki/themes`, without its themes. The publisher's Wrangler
 * configuration aliases `shiki/themes` to this module: Expressive Code
 * loads a theme from it only when one is named, and the renderer gives it
 * Starlight's two themes as objects (`code.ts`), so none is ever looked up.
 */
export const bundledThemes: Readonly<
  Record<string, () => Promise<{ default: unknown }>>
> = {};
