/**
 * Code blocks, framed by Expressive Code as the site's build frames them
 * (ADR-053): Starlight's configuration of it, ported from its MIT-licensed
 * sources because it reads Vite's virtual modules, with the platform's own
 * options on top.
 *
 * A part carries no style or script: the frames' stylesheet and script are
 * the site's, which its build links on every page. The renderer therefore
 * emits neither, and `render.test.ts` checks that the stylesheet these
 * options make is the one the fixture's build links, by its hash.
 */
import {
  createRenderer,
  ExpressiveCodeTheme,
  getStableObjectHash,
  type RehypeExpressiveCodeOptions,
  type ExpressiveCodeThemeInput,
  type RehypeExpressiveCodeRenderer,
} from 'rehype-expressive-code';
import { addClassName } from 'rehype-expressive-code/hast';

import { PLATFORM_CODE_FRAMES } from '../../../lib/code-frames.js';
import nightOwlDark from './themes/night-owl-dark.js';
import nightOwlLight from './themes/night-owl-light.js';

/** Starlight's tweaks to its bundled themes. */
function customizeBundledTheme(
  theme: ExpressiveCodeTheme,
): ExpressiveCodeTheme {
  theme.colors['titleBar.border'] = theme.colors['tab.activeBackground'];
  theme.colors['editorGroupHeader.tabsBorder'] =
    theme.colors['tab.activeBackground'];
  for (const setting of theme.settings) {
    if (setting.name?.includes('Link')) {
      setting.settings.fontStyle = 'underline';
    }
  }
  return theme;
}

/** Starlight's colors for the frames, from its CSS variables. */
function applyStarlightUiThemeColors(
  theme: ExpressiveCodeTheme,
): ExpressiveCodeTheme {
  const isDark = theme.type === 'dark';
  const neutralMinimal = isDark ? '#ffffff17' : '#0000001a';
  const neutralDimmed = isDark ? '#ffffff40' : '#00000055';
  const borderColor =
    'color-mix(in srgb, var(--sl-color-gray-5), transparent 25%)';
  theme.colors['titleBar.border'] = borderColor;
  theme.colors['editorGroupHeader.tabsBorder'] = borderColor;
  const backgroundColor = isDark
    ? 'var(--sl-color-black)'
    : 'var(--sl-color-gray-6)';
  theme.colors['titleBar.activeBackground'] = backgroundColor;
  theme.colors['editorGroupHeader.tabsBackground'] = backgroundColor;
  theme.colors['titleBar.activeForeground'] = 'var(--sl-color-text)';
  theme.colors['tab.activeForeground'] = 'var(--sl-color-text)';
  const activeBorderColor = isDark
    ? 'var(--sl-color-accent-high)'
    : 'var(--sl-color-accent)';
  theme.colors['tab.activeBorder'] = 'transparent';
  theme.colors['tab.activeBorderTop'] = activeBorderColor;
  theme.colors['scrollbarSlider.background'] = neutralMinimal;
  theme.colors['scrollbarSlider.hoverBackground'] = neutralDimmed;
  theme.bg = isDark ? '#23262f' : '#f6f7f9';
  theme.colors['editor.background'] = theme.bg;
  const editorBackgroundColor = isDark
    ? 'var(--sl-color-gray-6)'
    : 'var(--sl-color-gray-7)';
  theme.styleOverrides.frames = {
    editorBackground: editorBackgroundColor,
    terminalBackground: editorBackgroundColor,
    editorActiveTabBackground: editorBackgroundColor,
    terminalTitlebarDotsForeground: borderColor,
    terminalTitlebarDotsOpacity: '0.75',
    inlineButtonForeground: 'var(--sl-color-text)',
    frameBoxShadowCssValue: 'none',
  };
  theme.styleOverrides.textMarkers = {
    markBackground: neutralMinimal,
    markBorderColor: neutralDimmed,
  };
  return theme;
}

/** Starlight's own frame styles, which the platform's override. */
const STARLIGHT_STYLE_OVERRIDES = {
  borderRadius: '0px',
  borderWidth: '1px',
  codePaddingBlock: '0.75rem',
  codePaddingInline: '1rem',
  codeFontFamily: 'var(--__sl-font-mono)',
  codeFontSize: 'var(--sl-text-code)',
  codeLineHeight: 'var(--sl-line-height)',
  uiFontFamily: 'var(--__sl-font)',
  textMarkers: {
    lineDiffIndicatorMarginLeft: '0.25rem',
    defaultChroma: '45',
    backgroundOpacity: '60%',
  },
};

/** The options Starlight's preprocessor gives Expressive Code, with ours. */
function codeFrameOptions(): RehypeExpressiveCodeOptions {
  const { textMarkers, ...styleOverrides } = structuredClone(
    PLATFORM_CODE_FRAMES.styleOverrides,
  ) as typeof PLATFORM_CODE_FRAMES.styleOverrides & { textMarkers?: object };
  return {
    themes: [nightOwlDark, nightOwlLight].map((input) =>
      customizeBundledTheme(
        new ExpressiveCodeTheme(
          structuredClone(input) as ExpressiveCodeThemeInput,
        ),
      ),
    ),
    customizeTheme: applyStarlightUiThemeColors,
    defaultLocale: 'en',
    getBlockLocale: () => 'en',
    themeCssSelector: (theme, { styleVariants }) => {
      if (styleVariants.length >= 2) {
        const baseTheme = styleVariants[0]?.theme;
        const altTheme = styleVariants.find(
          (variant) => variant.theme.type !== baseTheme?.type,
        )?.theme;
        if (theme === baseTheme || theme === altTheme) {
          return `[data-theme='${theme.type}']`;
        }
      }
      return `[data-theme='${theme.name}']`;
    },
    cascadeLayer: 'starlight.components',
    styleOverrides: {
      ...STARLIGHT_STYLE_OVERRIDES,
      textMarkers: { ...STARLIGHT_STYLE_OVERRIDES.textMarkers, ...textMarkers },
      ...styleOverrides,
    },
    plugins: [
      {
        name: 'Starlight Plugin',
        hooks: {
          postprocessRenderedBlock: ({ renderData }) => {
            addClassName(renderData.blockAst, 'not-content');
          },
        },
      },
    ],
    shiki: structuredClone(PLATFORM_CODE_FRAMES.shiki),
  };
}

/** Where the site's build links the frames' stylesheet, by its hash. */
function codeFrameStylesheetHash(
  renderer: Pick<RehypeExpressiveCodeRenderer, 'baseStyles' | 'themeStyles'>,
): string {
  return getStableObjectHash(`${renderer.baseStyles}${renderer.themeStyles}`, {
    hashLength: 5,
  });
}

/**
 * A renderer that frames code blocks and adds neither the stylesheet nor
 * the script, which the site's pages link.
 */
export async function codeFrameRenderer(): Promise<{
  readonly renderer: RehypeExpressiveCodeRenderer;
  readonly stylesheetHash: string;
}> {
  const renderer = await createRenderer(codeFrameOptions());
  const stylesheetHash = codeFrameStylesheetHash(renderer);
  renderer.baseStyles = '';
  renderer.themeStyles = '';
  renderer.jsModules = [];
  return { renderer, stylesheetHash };
}
