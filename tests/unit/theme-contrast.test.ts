// Text colours that were raised to the 4.5:1 contrast normal text needs: the primary-coloured
// text on a primary tint in both app themes, and the dark code editor's colours for code
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { editor } from 'monaco-editor'
import { vs_dark as builtInDark } from 'monaco-editor/editor/standalone/common/themes'
import { language } from 'monaco-editor/languages/definitions/javascript/javascript'
import { describe, expect, it, vi } from 'vitest'
import { darkEditorTheme } from '../../src/renderer/src/lib/editor-theme'

// The highlighting definition reads one enum of the whole editor, which needs a page to load
vi.mock<{ languages: unknown }>(import('monaco-editor/editor/editor.api'), () => ({
  languages: { IndentAction: { None: 0, IndentOutdent: 2 } }
}))

type Rgb = [number, number, number]

const STYLESHEET = path.join(process.cwd(), 'src/renderer/src/styles/globals.css')
const THEMES: [string, string][] = [
  ['dark', ':root {'],
  ['light', ":root[data-theme='light'] {"]
]
// The background of the editor's built-in dark theme, which the dark theme inherits
const DARK_EDITOR_BACKGROUND = '1e1e1e'
// The opacity of the tint behind the primary text (`bg-primary/20`)
const TINT = 0.2
const NORMAL_TEXT = 4.5

/**
The theme's custom properties: each `--name: H S% L%;` line of its block
*/
function themeTokens(css: string, opening: string): Map<string, string> {
  const start = css.indexOf(opening)
  const block = css.slice(start, css.indexOf('}', start))
  return new Map(
    block.matchAll(/--([\w-]+): ([^;]+);/g).map(([, name = '', value = '']) => [name, value])
  )
}

function hslToRgb(value = ''): Rgb {
  const [h = 0, s = 0, l = 0] = value
    .split(/[\s%]+/)
    .filter((part) => part !== '')
    .map(Number)
  const lightness = l / 100
  const a = (s / 100) * Math.min(lightness, 1 - lightness)
  const channel = (n: number): number => {
    const k = (n + h / 30) % 12
    return Math.round((lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255)
  }
  return [channel(0), channel(8), channel(4)]
}

function hexToRgb(hex: string): Rgb {
  const channel = (index: number): number =>
    Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return [channel(0), channel(1), channel(2)]
}

function linear(value: number): number {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function contrast(one: Rgb, other: Rgb): number {
  const light = Math.max(luminance(one), luminance(other))
  const dark = Math.min(luminance(one), luminance(other))
  return (light + 0.05) / (dark + 0.05)
}

function over(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  const blend = (index: 0 | 1 | 2): number =>
    Math.round(top[index] * alpha + bottom[index] * (1 - alpha))
  return [blend(0), blend(1), blend(2)]
}

/**
The token names one action of the highlighting definition gives: a name, an object holding one or
one per case, or a list of actions
*/
function actionTokens(action: unknown): string[] {
  const names: string[] = []
  const rest: unknown[] = [action]
  while (rest.length > 0) {
    const part = rest.pop()
    if (typeof part === 'string') names.push(part)
    else if (typeof part === 'object' && part !== null) {
      const inner: unknown[] = 'token' in part ? [part.token] : Object.values(part)
      rest.push(...inner)
    }
  }
  return names
}

/**
Every token name JavaScript's highlighting can give a piece of code
*/
function javascriptTokens(): string[] {
  const actions: unknown[] = Object.values(language.tokenizer)
    .flat()
    .map((rule) => (Array.isArray(rule) ? rule[1] : rule.action))
  return [...new Set(actionTokens([language.defaultToken, ...actions]))]
}

/**
The colour the dark theme shows a token in: its last rule for the token's name, or for the nearest
shorter name (`regexp.escape` falls back to `regexp`, and every name to the unnamed rule)
*/
function darkTokenColour(token: string): string {
  const rules: editor.ITokenThemeRule[] = [...builtInDark.rules, ...darkEditorTheme.rules]
  const parts = token.split('.')
  const names = [...parts.map((_part, index) => parts.slice(0, parts.length - index).join('.')), '']
  for (const name of names) {
    const own = rules.findLast((rule) => rule.token === name && rule.foreground !== undefined)
    if (own?.foreground !== undefined) return own.foreground
  }
  throw new Error('The dark theme has no colour for unnamed tokens')
}

describe('theme contrast', () => {
  it('keeps primary text on a primary tint over a card at 4.5:1 in both themes', () => {
    const css = readFileSync(STYLESHEET, 'utf8')
    const ratios = THEMES.map(([theme, opening]): [string, number] => {
      const tokens = themeTokens(css, opening)
      const tint = over(hslToRgb(tokens.get('primary')), TINT, hslToRgb(tokens.get('card')))
      return [theme, contrast(hslToRgb(tokens.get('primary-text')), tint)]
    })
    process.stdout.write(
      `theme contrast: primary text ${ratios.map(([theme, ratio]) => [theme, ratio.toFixed(2)].join(' ')).join(', ')}\n`
    )

    expect(ratios.filter(([, ratio]) => ratio < NORMAL_TEXT)).toStrictEqual([])
    expect(ratios).toHaveLength(THEMES.length)
  })

  it('keeps comments in the dark code editor at 4.5:1', () => {
    const comment = darkEditorTheme.rules.find(({ token }) => token === 'comment')?.foreground ?? ''
    const ratio = contrast(hexToRgb(comment), hexToRgb(DARK_EDITOR_BACKGROUND))
    process.stdout.write(`theme contrast: dark editor comment ${ratio.toFixed(2)}\n`)

    expect(ratio).toBeGreaterThanOrEqual(NORMAL_TEXT)
  })

  it('keeps every colour the dark code editor gives JavaScript at 4.5:1', () => {
    const background = hexToRgb(DARK_EDITOR_BACKGROUND)
    const ratios = javascriptTokens().map((token): [string, number] => [
      token,
      contrast(hexToRgb(darkTokenColour(token)), background)
    ])
    const low = ratios.filter(([, ratio]) => ratio < NORMAL_TEXT)
    process.stdout.write(
      `theme contrast: dark editor token names ${String(ratios.length)}, too dim ${String(low.length)}\n`
    )

    expect(low).toStrictEqual([])
    // Names of every kind were read, not only the ones a rule spells directly
    expect(ratios.map(([token]) => token)).toStrictEqual(
      expect.arrayContaining(['comment', 'keyword', 'number.hex', 'regexp.escape', 'string', ''])
    )
  })

  it('keeps a bracket without a partner in the dark code editor at 4.5:1', () => {
    const colour = darkEditorTheme.colors['editorBracketHighlight.unexpectedBracket.foreground']
    const ratio = contrast(
      hexToRgb((colour ?? '').replace('#', '')),
      hexToRgb(DARK_EDITOR_BACKGROUND)
    )
    process.stdout.write(`theme contrast: dark editor bracket alone ${ratio.toFixed(2)}\n`)

    expect(ratio).toBeGreaterThanOrEqual(NORMAL_TEXT)
  })
})
