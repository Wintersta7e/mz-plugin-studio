// Text colours that were raised to the 4.5:1 contrast normal text needs: the primary-coloured
// text on a primary tint and the warning, error and success text in both app themes, and both code
// editors' colours for code
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { editor } from 'monaco-editor'
import 'monaco-editor/editor/common/core/editorColorRegistry'
import {
  vs as builtInLight,
  vs_dark as builtInDark
} from 'monaco-editor/editor/standalone/common/themes'
import { language } from 'monaco-editor/languages/definitions/javascript/javascript'
import { Registry } from 'monaco-editor/platform/registry/common/platform'
import { Extensions } from 'monaco-editor/platform/theme/common/colorUtils'
import { describe, expect, it, vi } from 'vitest'
import { darkEditorTheme, lightEditorTheme } from '../../src/renderer/src/lib/editor-theme'

// The highlighting definition reads one enum of the whole editor, which needs a page to load
vi.mock<{ languages: unknown }>(import('monaco-editor/editor/editor.api'), () => ({
  languages: { IndentAction: { None: 0, IndentOutdent: 2 } }
}))

type Rgb = [number, number, number]

/**
A code editor's theme: the app's own on top of the built-in one it inherits
*/
interface EditorLook {
  type: 'dark' | 'light'
  builtIn: editor.IStandaloneThemeData
  own: editor.IStandaloneThemeData
}

const STYLESHEET = path.join(process.cwd(), 'src/renderer/src/styles/globals.css')
const THEMES: [string, string][] = [
  ['dark', ':root {'],
  ['light', ":root[data-theme='light'] {"]
]
const DARK_EDITOR: EditorLook = { type: 'dark', builtIn: builtInDark, own: darkEditorTheme }
const LIGHT_EDITOR: EditorLook = { type: 'light', builtIn: builtInLight, own: lightEditorTheme }
const BRACKET_COLOURS = 'editorBracketHighlight.'
const SOME_TOKENS = ['comment', 'keyword', 'number.hex', 'regexp.escape', 'string', '']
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

function editorBackground({ builtIn, own }: EditorLook): Rgb {
  const id = 'editor.background'
  const colour = own.colors[id] ?? builtIn.colors[id]
  if (colour === undefined) throw new Error('The built-in theme has no background')
  return hexToRgb(colour.replace('#', ''))
}

/**
The colour the editor shows a named colour of its list in, over its background: the theme's, or the
editor's default for a theme of that type. Undefined for one it leaves unset, a see-through colour
*/
function shownColour(look: EditorLook, id: string): Rgb | undefined {
  const own = look.own.colors[id] ?? look.builtIn.colors[id]
  if (own !== undefined) return hexToRgb(own.replace('#', ''))
  const colour = Registry.as(Extensions.ColorContribution).resolveDefaultColor(id, look)?.rgba
  return colour === undefined || colour.a === 0
    ? undefined
    : over([colour.r, colour.g, colour.b], colour.a, editorBackground(look))
}

/**
The contrast of each colour the editor gives brackets: one per nesting level, and the one for a
bracket without a partner; prints how many it read
*/
function bracketRatios(look: EditorLook): [string, number][] {
  const ratios: [string, number][] = []
  for (const { id } of Registry.as(Extensions.ColorContribution).getColors()) {
    const colour = id.startsWith(BRACKET_COLOURS) ? shownColour(look, id) : undefined
    if (colour === undefined) continue
    ratios.push([id.replace(BRACKET_COLOURS, ''), contrast(colour, editorBackground(look))])
  }
  const shown = ratios.map(([name, ratio]) => [name, ratio.toFixed(2)].join(' ')).join(', ')
  process.stdout.write(
    `theme contrast: ${look.type} editor bracket colours ${String(ratios.length)}: ${shown}\n`
  )
  return ratios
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
The colour a theme shows a token in: its last rule for the token's name, or for the nearest
shorter name (`regexp.escape` falls back to `regexp`, and every name to the unnamed rule)
*/
function tokenColour({ builtIn, own: added }: EditorLook, token: string): string {
  const rules: editor.ITokenThemeRule[] = [...builtIn.rules, ...added.rules]
  const parts = token.split('.')
  const names = [...parts.map((_part, index) => parts.slice(0, parts.length - index).join('.')), '']
  for (const name of names) {
    const own = rules.findLast((rule) => rule.token === name && rule.foreground !== undefined)
    if (own?.foreground !== undefined) return own.foreground
  }
  throw new Error('The theme has no colour for unnamed tokens')
}

/**
The contrast of each token name of JavaScript's highlighting; prints how many it read
*/
function tokenRatios(look: EditorLook): [string, number][] {
  const background = editorBackground(look)
  const ratios = javascriptTokens().map((token): [string, number] => [
    token,
    contrast(hexToRgb(tokenColour(look, token)), background)
  ])
  process.stdout.write(
    `theme contrast: ${look.type} editor token names ${String(ratios.length)}, too dim ${String(tooDim(ratios).length)}\n`
  )
  return ratios
}

function tooDim(ratios: [string, number][]): [string, number][] {
  return ratios.filter(([, ratio]) => ratio < NORMAL_TEXT)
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

  it('keeps warning, error, success and muted text at 4.5:1 on what each stands on', () => {
    const css = readFileSync(STYLESHEET, 'utf8')
    const ratios = THEMES.flatMap(([theme, opening]) => {
      const tokens = themeTokens(css, opening)
      const colour = (name: string): Rgb => hslToRgb(tokens.get(name))
      const [card, muted] = [colour('card'), colour('muted')]
      // The counts and marks of the Analysis view: a 20% tint of amber and red over a card
      const grounds: [string, Rgb][] = [
        ['warning-text', over([254, 154, 0], TINT, card)],
        ['destructive-text', over([251, 44, 54], TINT, card)],
        ['success-text', card],
        ['muted-foreground', muted]
      ]
      return grounds.map(([name, ground]): [string, number] => [
        `${theme} ${name}`,
        contrast(colour(name), ground)
      ])
    })
    process.stdout.write(
      `theme contrast: state text ${ratios.map(([name, ratio]) => [name, ratio.toFixed(2)].join(' ')).join(', ')}\n`
    )

    expect(tooDim(ratios)).toStrictEqual([])
    expect(ratios).toHaveLength(THEMES.length * 4)
  })

  it('keeps comments in the dark code editor at 4.5:1', () => {
    const comment = darkEditorTheme.rules.find(({ token }) => token === 'comment')?.foreground ?? ''
    const ratio = contrast(hexToRgb(comment), editorBackground(DARK_EDITOR))
    process.stdout.write(`theme contrast: dark editor comment ${ratio.toFixed(2)}\n`)

    expect(ratio).toBeGreaterThanOrEqual(NORMAL_TEXT)
  })

  it('keeps every colour the dark code editor gives JavaScript at 4.5:1', () => {
    const ratios = tokenRatios(DARK_EDITOR)

    expect(tooDim(ratios)).toStrictEqual([])
    // Names of every kind were read, not only the ones a rule spells directly
    expect(ratios.map(([token]) => token)).toStrictEqual(expect.arrayContaining(SOME_TOKENS))
  })

  it('keeps every colour the light code editor gives JavaScript at 4.5:1', () => {
    const ratios = tokenRatios(LIGHT_EDITOR)

    expect(tooDim(ratios)).toStrictEqual([])
    expect(ratios.map(([token]) => token)).toStrictEqual(expect.arrayContaining(SOME_TOKENS))
  })

  it.each([
    ['dark', DARK_EDITOR],
    ['light', LIGHT_EDITOR]
  ])('keeps every bracket colour of the %s code editor at 4.5:1', (_type, look) => {
    const ratios = bracketRatios(look)

    expect(tooDim(ratios)).toStrictEqual([])
    // Three nesting levels have a colour, and a bracket without a partner has its own
    expect(ratios.map(([name]) => name)).toStrictEqual([
      'foreground1',
      'foreground2',
      'foreground3',
      'unexpectedBracket.foreground'
    ])
  })

  it('keeps a bracket without a partner in the dark code editor at 4.5:1', () => {
    const colour = darkEditorTheme.colors['editorBracketHighlight.unexpectedBracket.foreground']
    const ratio = contrast(hexToRgb((colour ?? '').replace('#', '')), editorBackground(DARK_EDITOR))
    process.stdout.write(`theme contrast: dark editor bracket alone ${ratio.toFixed(2)}\n`)

    expect(ratio).toBeGreaterThanOrEqual(NORMAL_TEXT)
  })
})
