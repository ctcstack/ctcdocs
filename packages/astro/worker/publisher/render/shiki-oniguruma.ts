/**
 * Shiki's WebAssembly engine, left out. The publisher's Wrangler
 * configuration aliases `shiki/engine/oniguruma` and `shiki/wasm` to this
 * module: the platform highlights with Shiki's JavaScript engine
 * (`PLATFORM_CODE_FRAMES`), so Expressive Code never asks for this one.
 */
export function createOnigurumaEngine(): never {
  throw new Error("The publisher bundles Shiki's JavaScript engine alone.");
}
