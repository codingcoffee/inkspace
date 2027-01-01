/**
 * Style tables and themes. Themes are plain data turned into CSS custom
 * properties on the editor root, so hosts can restyle inkspace with CSS alone.
 */
import type { Color, Font, Size } from '../model/schema'

export const STROKE_WIDTH: Record<Size, number> = { s: 2, m: 3.25, l: 5, xl: 8 }
export const FONT_SIZE: Record<Size, number> = { s: 15, m: 19, l: 26, xl: 36 }
export const STICKY_FONT_SIZE: Record<Size, number> = { s: 16, m: 21, l: 28, xl: 38 }
export const ARROW_LABEL_SIZE: Record<Size, number> = { s: 13, m: 15, l: 18, xl: 22 }

export const FONT_FAMILY: Record<Font, string> = {
  sans: 'var(--inkspace-font-sans)',
  serif: 'var(--inkspace-font-serif)',
  mono: 'var(--inkspace-font-mono)',
  hand: 'var(--inkspace-font-hand)',
}

export interface ColorSwatch {
  /** Strokes and text. */
  solid: string
  /** Light tint for "semi" fills and stickies. */
  semi: string
  /** Text drawn on a solid fill. */
  onSolid: string
}

export interface Theme {
  name: string
  dark: boolean
  colors: Record<Color, ColorSwatch>
  ui: {
    background: string
    grid: string
    panel: string
    panelBorder: string
    panelShadow: string
    text: string
    muted: string
    accent: string
    accentText: string
    selection: string
    selectionFill: string
    hover: string
    frameFill: string
    docFill: string
    codeBg: string
  }
  fonts: { sans: string; serif: string; mono: string; hand: string }
}

// Sans, mono and hand are built in (see fonts.ts), so they don't depend on what the machine
// has installed. What follows them covers characters outside Latin. Named here rather than
// imported: the Go engine bundles this file, and must not carry the font data.
const FONTS = {
  sans: "'Inkspace Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  serif: "'Iowan Old Style', 'Charter', Georgia, 'Times New Roman', serif",
  mono: "'Inkspace Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  hand: "'Inkspace Hand', 'Chalkboard SE', 'Comic Sans MS', cursive",
}

export const lightTheme: Theme = {
  name: 'light',
  dark: false,
  colors: {
    black: { solid: '#1d1d1f', semi: '#e8e8ea', onSolid: '#ffffff' },
    grey: { solid: '#8a8f98', semi: '#eef0f2', onSolid: '#ffffff' },
    blue: { solid: '#2f6fed', semi: '#dde8fd', onSolid: '#ffffff' },
    violet: { solid: '#7b4fe0', semi: '#ebe2fb', onSolid: '#ffffff' },
    red: { solid: '#e0393e', semi: '#fbe0e0', onSolid: '#ffffff' },
    orange: { solid: '#ef7a1a', semi: '#fde7d4', onSolid: '#ffffff' },
    yellow: { solid: '#e8b300', semi: '#fff3bf', onSolid: '#1d1d1f' },
    green: { solid: '#1f9d55', semi: '#d9f2e3', onSolid: '#ffffff' },
    teal: { solid: '#0e9aa7', semi: '#d5f1f3', onSolid: '#ffffff' },
    pink: { solid: '#e0458f', semi: '#fbe0ee', onSolid: '#ffffff' },
    white: { solid: '#ffffff', semi: '#ffffff', onSolid: '#1d1d1f' },
  },
  ui: {
    background: '#f8f8f7',
    grid: 'rgba(29, 29, 31, 0.13)',
    panel: '#ffffff',
    panelBorder: 'rgba(29, 29, 31, 0.08)',
    panelShadow: '0 1px 2px rgba(0,0,0,.06), 0 8px 24px rgba(0,0,0,.08)',
    text: '#1d1d1f',
    muted: '#6e6e73',
    accent: '#2f6fed',
    accentText: '#ffffff',
    selection: '#2f6fed',
    selectionFill: 'rgba(47, 111, 237, 0.08)',
    hover: 'rgba(29, 29, 31, 0.06)',
    frameFill: 'rgba(255, 255, 255, 0.6)',
    docFill: '#ffffff',
    codeBg: 'rgba(29, 29, 31, 0.06)',
  },
  fonts: FONTS,
}

export const darkTheme: Theme = {
  name: 'dark',
  dark: true,
  colors: {
    black: { solid: '#ececee', semi: '#2c2d31', onSolid: '#18181b' },
    grey: { solid: '#9ba1ab', semi: '#2a2c30', onSolid: '#18181b' },
    blue: { solid: '#5b8ff9', semi: '#1d2a45', onSolid: '#0d1424' },
    violet: { solid: '#a183f2', semi: '#2a2241', onSolid: '#150f24' },
    red: { solid: '#f2676b', semi: '#3d2122', onSolid: '#230c0d' },
    orange: { solid: '#f79a4d', semi: '#3d2a1b', onSolid: '#24160a' },
    yellow: { solid: '#f2c94c', semi: '#3a3216', onSolid: '#1d1806' },
    green: { solid: '#4cc285', semi: '#18342a', onSolid: '#0a1f14' },
    teal: { solid: '#3cc4cf', semi: '#14343a', onSolid: '#06191c' },
    pink: { solid: '#f070ad', semi: '#3b1f2f', onSolid: '#230c18' },
    white: { solid: '#18181b', semi: '#1f2023', onSolid: '#ececee' },
  },
  ui: {
    background: '#141416',
    grid: 'rgba(236, 236, 238, 0.10)',
    panel: '#1f2023',
    panelBorder: 'rgba(236, 236, 238, 0.08)',
    panelShadow: '0 1px 2px rgba(0,0,0,.4), 0 8px 24px rgba(0,0,0,.4)',
    text: '#ececee',
    muted: '#9a9aa2',
    accent: '#5b8ff9',
    accentText: '#0d1424',
    selection: '#5b8ff9',
    selectionFill: 'rgba(91, 143, 249, 0.12)',
    hover: 'rgba(236, 236, 238, 0.08)',
    frameFill: 'rgba(31, 32, 35, 0.6)',
    docFill: '#1c1d20',
    codeBg: 'rgba(236, 236, 238, 0.08)',
  },
  fonts: FONTS,
}

export const paperTheme: Theme = {
  ...lightTheme,
  name: 'paper',
  ui: { ...lightTheme.ui, background: '#f4efe4', grid: 'rgba(80, 60, 30, 0.14)', panel: '#fbf8f1', docFill: '#fffdf8', frameFill: 'rgba(251,248,241,.6)' },
  colors: { ...lightTheme.colors, black: { solid: '#2b2620', semi: '#e9e2d3', onSolid: '#fbf8f1' } },
  fonts: { ...FONTS, sans: FONTS.serif },
}

export const midnightTheme: Theme = {
  ...darkTheme,
  name: 'midnight',
  ui: { ...darkTheme.ui, background: '#0b1020', grid: 'rgba(140, 170, 255, 0.10)', panel: '#121a30', docFill: '#111831', frameFill: 'rgba(18,26,48,.6)', accent: '#7aa2ff' },
}

export const THEMES: Record<string, Theme> = { light: lightTheme, dark: darkTheme, paper: paperTheme, midnight: midnightTheme }

/** Colours of code blocks. */
export interface CodePalette {
  bg: string
  text: string
  comment: string
  keyword: string
  string: string
  number: string
  title: string
  type: string
  param: string
}

/** Monokai, with comments lighter than its #75715e, which is hard to read. */
const MONOKAI: CodePalette = {
  bg: '#272822', text: '#f8f8f2', comment: '#908c78', keyword: '#f92672', string: '#e6db74', number: '#ae81ff', title: '#a6e22e', type: '#66d9ef', param: '#fd971f',
}
/** Monokai's hues, darkened to read on a light background. */
const MONOKAI_LIGHT: Omit<CodePalette, 'bg' | 'text'> = {
  comment: '#6b6858', keyword: '#c4114f', string: '#766500', number: '#7338c9', title: '#467000', type: '#046a80', param: '#a34a00',
}

/** Code block colours for a theme: Monokai on dark ones, its light counterpart on the theme's own code background otherwise. */
export const codePalette = (t: Theme): CodePalette => (t.dark ? MONOKAI : { bg: t.ui.codeBg, text: t.ui.text, ...MONOKAI_LIGHT })

/** CSS custom properties for a theme. */
export function themeToCss(t: Theme): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const [name, c] of Object.entries(t.colors)) {
    vars[`--inkspace-${name}`] = c.solid
    vars[`--inkspace-${name}-semi`] = c.semi
    vars[`--inkspace-${name}-on`] = c.onSolid
  }
  const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
  for (const [k, v] of Object.entries(t.ui)) vars[`--inkspace-${kebab(k)}`] = v
  for (const [k, v] of Object.entries(codePalette(t))) vars[`--inkspace-hl-${k}`] = v
  for (const [k, v] of Object.entries(t.fonts)) vars[`--inkspace-font-${k}`] = v
  return vars
}

export const colorVar = (c: Color) => `var(--inkspace-${c})`
export const semiVar = (c: Color) => `var(--inkspace-${c}-semi)`
export const onSolidVar = (c: Color) => `var(--inkspace-${c}-on)`
