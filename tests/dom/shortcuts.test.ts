// COV-10: shortcuts.ts tests
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  ariaKeyShortcuts,
  COMMAND_CATEGORIES,
  keyedCommands,
  keyLabel,
  matchShortcut,
  menuCommands,
  SHORTCUTS,
  shortcutToHandle,
  shouldOverrideMonaco,
  type ShortcutDefinition
} from '../../src/renderer/src/lib/shortcuts'
import { physicalKey } from './support/physical-key'

function makeKeyboardEvent(options: {
  code: string
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  metaKey?: boolean
}): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    code: options.code,
    ctrlKey: options.ctrlKey ?? false,
    shiftKey: options.shiftKey ?? false,
    altKey: options.altKey ?? false,
    metaKey: options.metaKey ?? false
  })
}

function expectShortcut(event: KeyboardEvent, key: string): void {
  expect(matchShortcut(event)).toMatchObject({ key })
}

/**
The one command of the app's list that `key` runs
*/
function commandFor(key: string): ShortcutDefinition {
  const [command, ...others] = SHORTCUTS.filter((shortcut) => shortcut.key === key)
  if (command === undefined || others.length > 0) throw new Error(`not one command for ${key}`)
  return command
}

describe('the command list', () => {
  it('every command has its own id, and every key runs its own command only', () => {
    const keyed = keyedCommands()
    const inMenus = COMMAND_CATEGORIES.flatMap((category) => menuCommands(category))
    process.stdout.write(
      `commands: entries ${String(SHORTCUTS.length)}, keyed ${String(keyed.length)}, menu items ${String(inMenus.length)}\n`
    )

    expect(SHORTCUTS.length).toBeGreaterThan(0)
    expect(keyed.length).toBeGreaterThan(0)
    expect(new Set(SHORTCUTS.map((command) => command.id)).size).toBe(SHORTCUTS.length)
    // The one command that is not in a menu opens the menus
    expect(inMenus).toHaveLength(SHORTCUTS.length - 1)

    const pressed = keyed.map(({ key }) => {
      const event = makeKeyboardEvent({
        code: physicalKey(key),
        ctrlKey: key.startsWith('ctrl+'),
        shiftKey: key.includes('shift+')
      })
      return { key, runs: matchShortcut(event)?.id }
    })

    expect(pressed).toStrictEqual(keyed.map(({ id, key }) => ({ key, runs: id })))
  })

  it('f1 is listed under Help, and every category has a command', () => {
    expect(commandFor('f1').category).toBe('Help')
    expect(new Set(SHORTCUTS.map((command) => command.category))).toStrictEqual(
      new Set(COMMAND_CATEGORIES)
    )
  })

  it.each([
    ['ctrl+shift+s', 'Ctrl+Shift+S'],
    ['ctrl+,', 'Ctrl+,'],
    ['ctrl+1', 'Ctrl+1'],
    ['ctrl+-', 'Ctrl+-'],
    ['f5', 'F5']
  ])('%s is shown as %s', (key, label) => {
    expect(keyLabel(key)).toBe(label)
  })

  it.each([
    ['ctrl+shift+s', 'Control+Shift+S'],
    ['ctrl+,', 'Control+,'],
    ['ctrl+1', 'Control+1'],
    ['f5', 'F5']
  ])('%s is announced as %s', (key, announced) => {
    expect(ariaKeyShortcuts(key)).toBe(announced)
  })
})

describe(matchShortcut, () => {
  it.each<readonly [string, Parameters<typeof makeKeyboardEvent>[0], string]>([
    ['matches ctrl+s', { code: 'KeyS', ctrlKey: true }, 'ctrl+s'],
    [
      'matches ctrl+shift+z (redo)',
      { code: 'KeyZ', ctrlKey: true, shiftKey: true },
      'ctrl+shift+z'
    ],
    ['matches f5', { code: 'F5' }, 'f5'],
    ['matches ctrl+1 (switch to Meta tab)', { code: 'Digit1', ctrlKey: true }, 'ctrl+1'],
    ['matches ctrl+, (open settings)', { code: 'Comma', ctrlKey: true }, 'ctrl+,'],
    ['matches ctrl+b (toggle code preview)', { code: 'KeyB', ctrlKey: true }, 'ctrl+b'],
    [
      'matches ctrl+shift+s (save all)',
      { code: 'KeyS', ctrlKey: true, shiftKey: true },
      'ctrl+shift+s'
    ],
    [
      'matches ctrl+shift+e (toggle plugin browser)',
      { code: 'KeyE', ctrlKey: true, shiftKey: true },
      'ctrl+shift+e'
    ]
  ])('%s', (_title, options, key) => {
    expect.hasAssertions()

    expectShortcut(makeKeyboardEvent(options), key)
  })

  it('returns null for alt+key combinations', () => {
    const event = makeKeyboardEvent({ code: 'KeyS', altKey: true })
    const result = matchShortcut(event)

    expect(result).toBeNull()
  })

  it('returns null for unbound key', () => {
    const event = makeKeyboardEvent({ code: 'KeyQ', ctrlKey: true })
    const result = matchShortcut(event)

    expect(result).toBeNull()
  })

  it('returns null for plain key press without modifiers (non-F key)', () => {
    const event = makeKeyboardEvent({ code: 'KeyS' })
    const result = matchShortcut(event)

    expect(result).toBeNull()
  })

  it('matches cmd+s on macOS (metaKey)', () => {
    expect.hasAssertions()

    const event = new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true })
    expectShortcut(event, 'ctrl+s')
  })

  it('matches ctrl+w (close plugin)', () => {
    const event = makeKeyboardEvent({ code: 'KeyW', ctrlKey: true })

    expect(matchShortcut(event)).toMatchObject({ id: 'close-plugin', key: 'ctrl+w' })
  })

  it('matches f1 (show shortcuts help)', () => {
    expect.hasAssertions()

    const event = makeKeyboardEvent({ code: 'F1' })
    expectShortcut(event, 'f1')
  })
})

describe(shouldOverrideMonaco, () => {
  it('lets exactly these keys through while the code editor has the focus', () => {
    const through = keyedCommands().filter((command) => shouldOverrideMonaco(command))

    expect(through.map(({ key }) => key)).toStrictEqual([
      'ctrl+s',
      'ctrl+n',
      'ctrl+o',
      'ctrl+shift+s',
      'ctrl+w',
      'ctrl+b',
      'ctrl+shift+e',
      'ctrl+=',
      'ctrl+-',
      'ctrl+0',
      'f1',
      'f10'
    ])
  })

  it('returns true for ctrl+s (global override)', () => {
    expect(shouldOverrideMonaco(commandFor('ctrl+s'))).toBe(true)
  })

  it('returns true for ctrl+shift+s (save all)', () => {
    expect(shouldOverrideMonaco(commandFor('ctrl+shift+s'))).toBe(true)
  })

  it('returns true for ctrl+b (toggle preview)', () => {
    expect(shouldOverrideMonaco(commandFor('ctrl+b'))).toBe(true)
  })

  it('returns true for ctrl+shift+e (toggle plugin browser)', () => {
    expect(shouldOverrideMonaco(commandFor('ctrl+shift+e'))).toBe(true)
  })

  it('returns false for ctrl+z (undo — Monaco should handle)', () => {
    expect(shouldOverrideMonaco(commandFor('ctrl+z'))).toBe(false)
  })

  it('returns false for f5', () => {
    expect(shouldOverrideMonaco(commandFor('f5'))).toBe(false)
  })
})

describe(shortcutToHandle, () => {
  beforeEach(() => {
    // Reset document.activeElement by default (no Monaco editor focused)
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(document.body)
  })

  it('returns the shortcut when no Monaco editor is focused', () => {
    const event = makeKeyboardEvent({ code: 'KeyS', ctrlKey: true })
    const result = shortcutToHandle(event)

    expect(result).toMatchObject({ key: 'ctrl+s' })
  })

  it('returns null for unrecognized shortcut', () => {
    const event = makeKeyboardEvent({ code: 'KeyQ', ctrlKey: true })
    const result = shortcutToHandle(event)

    expect(result).toBeNull()
  })

  it('returns the shortcut for global override shortcuts even with Monaco focused', () => {
    // Create a mock Monaco editor element
    const editorDiv = document.createElement('div')
    editorDiv.className = 'monaco-editor'
    const inputElement = document.createElement('textarea')
    editorDiv.append(inputElement)
    document.body.append(editorDiv)

    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(inputElement)

    const event = makeKeyboardEvent({ code: 'KeyS', ctrlKey: true })
    const result = shortcutToHandle(event)

    // ctrl+s overrides the editor, so it should still return
    expect(result).toMatchObject({ key: 'ctrl+s' })

    editorDiv.remove()
  })

  it('returns null for non-global shortcuts when Monaco is focused', () => {
    // Create a mock Monaco editor element
    const editorDiv = document.createElement('div')
    editorDiv.className = 'monaco-editor'
    const inputElement = document.createElement('textarea')
    editorDiv.append(inputElement)
    document.body.append(editorDiv)

    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(inputElement)

    // ctrl+z does not override the editor
    const event = makeKeyboardEvent({ code: 'KeyZ', ctrlKey: true })
    const result = shortcutToHandle(event)

    expect(result).toBeNull()

    editorDiv.remove()
  })
})
