/**
 * The platform's Expressive Code options: what the site's build gives
 * Starlight, and what the publisher renders a document's code blocks with
 * (ADR-053), so both draw the same frames against the same stylesheet.
 *
 * Only what differs from Starlight's own defaults, which already resolve to
 * the site's monospace family at 0.875rem. The frame takes the reference's
 * geometry — a hairline box at the page radius on the sunken ground — and
 * code sets tighter than prose, because 1.75 leading on a fixed-width face
 * reads as a list rather than a block.
 *
 * Syntax is highlighted by Shiki's JavaScript engine, not its WebAssembly
 * one, because the publisher runs in a Worker; the build uses the same
 * engine so that the two never tokenize a block differently.
 */
export const PLATFORM_CODE_FRAMES = {
  shiki: { engine: 'javascript' },
  styleOverrides: {
    borderColor: 'var(--sl-color-hairline)',
    borderRadius: '0.5rem',
    codeBackground: 'var(--kb-surface-sunken)',
    codeLineHeight: '1.625',
    frames: {
      editorTabBarBackground: 'transparent',
      editorTabBarBorderBottomColor: 'var(--sl-color-hairline)',
      editorActiveTabBackground: 'transparent',
      editorActiveTabBorderColor: 'transparent',
      editorActiveTabIndicatorTopColor: 'transparent',
      editorActiveTabForeground: 'var(--sl-color-white)',
      terminalBackground: 'var(--kb-surface-sunken)',
      terminalTitlebarBackground: 'transparent',
      terminalTitlebarBorderBottomColor: 'var(--sl-color-hairline)',
      terminalTitlebarForeground: 'var(--sl-color-gray-3)',
      frameBoxShadowCssValue: 'none',
    },
  },
} as const;
