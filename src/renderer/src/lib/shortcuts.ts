// The heading each command is listed under, in the order they are shown
export const COMMAND_CATEGORIES = ['File', 'Edit', 'View', 'Navigation', 'Help'] as const

type CommandCategory = (typeof COMMAND_CATEGORIES)[number]

export type CommandId =
  | 'save'
  | 'new-plugin'
  | 'open-project'
  | 'save-all'
  | 'close-plugin'
  | 'undo'
  | 'redo'
  | 'regenerate-preview'
  | 'open-settings'
  | 'toggle-preview'
  | 'toggle-plugin-browser'
  | 'tab-meta'
  | 'tab-parameters'
  | 'tab-commands'
  | 'tab-structs'
  | 'tab-code'
  | 'show-shortcuts'

export interface ShortcutDefinition {
  readonly id: CommandId
  /**
  The keys that run the command, such as `ctrl+shift+s`; null for a command with no key
  */
  readonly key: string | null
  readonly description: string
  readonly category: CommandCategory
  /**
  Whether the key runs the command while the code editor has the focus
  */
  readonly overridesEditor: boolean
}

type KeyedCommand = ShortcutDefinition & { readonly key: string }

/**
@internal exported for tests
*/
export const SHORTCUTS: readonly ShortcutDefinition[] = [
  // File
  {
    id: 'save',
    key: 'ctrl+s',
    description: 'Save / Export plugin',
    category: 'File',
    overridesEditor: true
  },
  {
    id: 'new-plugin',
    key: 'ctrl+n',
    description: 'New plugin',
    category: 'File',
    overridesEditor: true
  },
  {
    id: 'open-project',
    key: 'ctrl+o',
    description: 'Open project',
    category: 'File',
    overridesEditor: true
  },
  {
    id: 'save-all',
    key: 'ctrl+shift+s',
    description: 'Save all open plugins',
    category: 'File',
    overridesEditor: true
  },
  {
    id: 'close-plugin',
    key: 'ctrl+w',
    description: 'Close plugin',
    category: 'File',
    overridesEditor: true
  },

  // Edit
  {
    id: 'undo',
    key: 'ctrl+z',
    description: 'Undo',
    category: 'Edit',
    overridesEditor: false
  },
  {
    id: 'redo',
    key: 'ctrl+shift+z',
    description: 'Redo',
    category: 'Edit',
    overridesEditor: false
  },

  // View
  {
    id: 'regenerate-preview',
    key: 'f5',
    description: 'Regenerate preview',
    category: 'View',
    overridesEditor: false
  },
  {
    id: 'open-settings',
    key: 'ctrl+,',
    description: 'Open settings',
    category: 'View',
    overridesEditor: false
  },
  {
    id: 'toggle-preview',
    key: 'ctrl+b',
    description: 'Toggle code preview',
    category: 'View',
    overridesEditor: true
  },
  {
    id: 'toggle-plugin-browser',
    key: 'ctrl+shift+e',
    description: 'Toggle plugin browser',
    category: 'View',
    overridesEditor: true
  },

  // Navigation
  {
    id: 'tab-meta',
    key: 'ctrl+1',
    description: 'Switch to Meta tab',
    category: 'Navigation',
    overridesEditor: false
  },
  {
    id: 'tab-parameters',
    key: 'ctrl+2',
    description: 'Switch to Parameters tab',
    category: 'Navigation',
    overridesEditor: false
  },
  {
    id: 'tab-commands',
    key: 'ctrl+3',
    description: 'Switch to Commands tab',
    category: 'Navigation',
    overridesEditor: false
  },
  {
    id: 'tab-structs',
    key: 'ctrl+4',
    description: 'Switch to Structs tab',
    category: 'Navigation',
    overridesEditor: false
  },
  {
    id: 'tab-code',
    key: 'ctrl+5',
    description: 'Switch to Code tab',
    category: 'Navigation',
    overridesEditor: false
  },

  // Help
  {
    id: 'show-shortcuts',
    key: 'f1',
    description: 'Show keyboard shortcuts',
    category: 'Help',
    overridesEditor: true
  }
]

/**
The commands that have a key, in list order
*/
export function keyedCommands(): KeyedCommand[] {
  return SHORTCUTS.filter((command): command is KeyedCommand => command.key !== null)
}

/**
A key as the app shows it: `ctrl+shift+s` is `Ctrl+Shift+S`
*/
export function keyLabel(key: string): string {
  return key
    .split('+')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('+')
}

/**
@internal exported for tests
*/
export function matchShortcut(event: KeyboardEvent): ShortcutDefinition | null {
  if (event.altKey) return null

  const isCtrl = event.ctrlKey || event.metaKey
  const isShift = event.shiftKey
  const code = event.code

  for (const shortcut of keyedCommands()) {
    const parts = new Set(shortcut.key.split('+'))
    const isNeedsCtrl = parts.has('ctrl')
    const isNeedsShift = parts.has('shift')
    const mainKey = shortcut.key.slice(shortcut.key.lastIndexOf('+') + 1)
    const expectedCode = keyToCode(mainKey)

    if (isNeedsCtrl === isCtrl && isNeedsShift === isShift && code === expectedCode) {
      return shortcut
    }
  }
  return null
}

/**
@internal exported for tests
*/
export function shouldOverrideMonaco(shortcut: ShortcutDefinition): boolean {
  return shortcut.overridesEditor
}

function isMonacoFocused(): boolean {
  return !!document.activeElement?.closest('.monaco-editor')
}

export function shortcutToHandle(event: KeyboardEvent): ShortcutDefinition | null {
  const shortcut = matchShortcut(event)
  if (!shortcut) return null

  if (isMonacoFocused() && !shouldOverrideMonaco(shortcut)) {
    return null
  }

  return shortcut
}

function keyToCode(key: string): string {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`
  if (/^\d$/.test(key)) return `Digit${key}`
  if (/^f\d+$/i.test(key)) return key.toUpperCase()
  if (key === ',') return 'Comma'
  if (key === '.') return 'Period'
  return key
}
