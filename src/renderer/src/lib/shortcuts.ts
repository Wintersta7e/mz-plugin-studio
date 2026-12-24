// The heading each command is listed under, in the order they are shown
export const COMMAND_CATEGORIES = ['File', 'Edit', 'View', 'Navigation', 'Help'] as const

type CommandCategory = (typeof COMMAND_CATEGORIES)[number]

export type CommandId =
  | 'save'
  | 'new-plugin'
  | 'new-from-template'
  | 'open-project'
  | 'save-all'
  | 'close-plugin'
  | 'undo'
  | 'redo'
  | 'regenerate-preview'
  | 'open-settings'
  | 'toggle-preview'
  | 'toggle-plugin-browser'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'tab-meta'
  | 'tab-parameters'
  | 'tab-commands'
  | 'tab-structs'
  | 'tab-code'
  | 'show-shortcuts'
  | 'open-menu'

/**
What is open in the app, which decides what the menus offer
*/
export interface CommandContext {
  /**
  Whether any plugin is open, shown or in the background
  */
  readonly hasPlugin: boolean
  readonly hasShownPlugin: boolean
  readonly hasProject: boolean
}

export interface ShortcutDefinition {
  readonly id: CommandId
  /**
  The keys that run the command, such as `ctrl+shift+s`; null for a command with no key
  */
  readonly key: string | null
  /**
  More keys that run it, named like `key` and shown nowhere
  */
  readonly aliases?: readonly string[]
  /**
  Characters that run it when typed with Ctrl, wherever the keyboard has them
  */
  readonly typed?: readonly string[]
  readonly description: string
  readonly category: CommandCategory
  /**
  Whether the key runs the command while the code editor has the focus
  */
  readonly overridesEditor: boolean
  /**
  Whether the command has something to act on; one without it always has. Only the menus ask: the
  key runs the command either way.
  */
  readonly isEnabled?: (context: CommandContext) => boolean
}

type KeyedCommand = ShortcutDefinition & { readonly key: string }

const hasOpenPlugin = ({ hasPlugin }: CommandContext): boolean => hasPlugin
const isPluginShown = ({ hasShownPlugin }: CommandContext): boolean => hasShownPlugin
const hasOpenProject = ({ hasProject }: CommandContext): boolean => hasProject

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
    overridesEditor: true,
    isEnabled: isPluginShown
  },
  {
    id: 'new-plugin',
    key: 'ctrl+n',
    description: 'New plugin',
    category: 'File',
    overridesEditor: true
  },
  {
    id: 'new-from-template',
    key: null,
    description: 'New from template',
    category: 'File',
    overridesEditor: false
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
    overridesEditor: true,
    isEnabled: hasOpenPlugin
  },
  {
    id: 'close-plugin',
    key: 'ctrl+w',
    description: 'Close plugin',
    category: 'File',
    overridesEditor: true,
    isEnabled: isPluginShown
  },

  // Edit
  {
    id: 'undo',
    key: 'ctrl+z',
    description: 'Undo',
    category: 'Edit',
    overridesEditor: false,
    isEnabled: isPluginShown
  },
  {
    id: 'redo',
    key: 'ctrl+shift+z',
    description: 'Redo',
    category: 'Edit',
    overridesEditor: false,
    isEnabled: isPluginShown
  },

  // View
  {
    id: 'regenerate-preview',
    key: 'f5',
    description: 'Regenerate preview',
    category: 'View',
    overridesEditor: false,
    isEnabled: isPluginShown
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
    overridesEditor: true,
    isEnabled: isPluginShown
  },
  {
    id: 'toggle-plugin-browser',
    key: 'ctrl+shift+e',
    description: 'Toggle plugin browser',
    category: 'View',
    overridesEditor: true,
    isEnabled: hasOpenProject
  },
  {
    id: 'zoom-in',
    key: 'ctrl+=',
    aliases: ['ctrl+shift+=', 'ctrl+numpadadd'],
    typed: ['=', '+'],
    description: 'Zoom in',
    category: 'View',
    overridesEditor: true
  },
  {
    id: 'zoom-out',
    key: 'ctrl+-',
    aliases: ['ctrl+numpadsubtract'],
    typed: ['-'],
    description: 'Zoom out',
    category: 'View',
    overridesEditor: true
  },
  {
    id: 'zoom-reset',
    key: 'ctrl+0',
    description: 'Reset zoom',
    category: 'View',
    overridesEditor: true
  },

  // Navigation
  {
    id: 'tab-meta',
    key: 'ctrl+1',
    description: 'Switch to Meta tab',
    category: 'Navigation',
    overridesEditor: false,
    isEnabled: isPluginShown
  },
  {
    id: 'tab-parameters',
    key: 'ctrl+2',
    description: 'Switch to Parameters tab',
    category: 'Navigation',
    overridesEditor: false,
    isEnabled: isPluginShown
  },
  {
    id: 'tab-commands',
    key: 'ctrl+3',
    description: 'Switch to Commands tab',
    category: 'Navigation',
    overridesEditor: false,
    isEnabled: isPluginShown
  },
  {
    id: 'tab-structs',
    key: 'ctrl+4',
    description: 'Switch to Structs tab',
    category: 'Navigation',
    overridesEditor: false,
    isEnabled: isPluginShown
  },
  {
    id: 'tab-code',
    key: 'ctrl+5',
    description: 'Switch to Code tab',
    category: 'Navigation',
    overridesEditor: false,
    isEnabled: isPluginShown
  },

  // Help
  {
    id: 'show-shortcuts',
    key: 'f1',
    description: 'Show keyboard shortcuts',
    category: 'Help',
    overridesEditor: true
  },
  {
    id: 'open-menu',
    key: 'f10',
    description: 'Open the menu',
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
The commands in the menu of `category`, with a key or without: every one but the one that opens the
menus
*/
export function menuCommands(category: CommandCategory): ShortcutDefinition[] {
  return SHORTCUTS.filter((command) => command.category === category && command.id !== 'open-menu')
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
A key as screen readers take it from `aria-keyshortcuts`: `ctrl+s` is `Control+S`
*/
export function ariaKeyShortcuts(key: string): string {
  return keyLabel(key).replace(/^Ctrl/, 'Control')
}

/**
The keys of the command `id` for `aria-keyshortcuts`; empty for a command with no key
*/
export function ariaKeysOf(id: CommandId): string {
  return keyedCommands()
    .filter((command) => command.id === id)
    .map(({ key }) => ariaKeyShortcuts(key))
    .join(' ')
}

// Whether `event` presses `key`, named by its place on a US keyboard
function isPressed(key: string, event: KeyboardEvent): boolean {
  const parts = new Set(key.split('+'))
  return (
    parts.has('ctrl') === (event.ctrlKey || event.metaKey) &&
    parts.has('shift') === event.shiftKey &&
    event.code === keyToCode(key.slice(key.lastIndexOf('+') + 1))
  )
}

/**
The command `event` runs. A command that names characters goes by the character typed first, as
other keyboards have it elsewhere, even where a US one has its opposite. Every other command goes by
the place of its key, also where that key types one of those characters.
@internal exported for tests
*/
export function matchShortcut(event: KeyboardEvent): ShortcutDefinition | null {
  if (event.altKey) return null

  const commands = keyedCommands()
  const byPlace = commands.find(({ key, aliases = [] }) =>
    [key, ...aliases].some((pressed) => isPressed(pressed, event))
  )
  if (byPlace !== undefined && byPlace.typed === undefined) return byPlace

  const byCharacter =
    event.ctrlKey || event.metaKey
      ? commands.find(({ typed = [] }) => typed.includes(event.key))
      : undefined
  return byCharacter ?? byPlace ?? null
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

// The keys whose code is not made from their name
const KEY_CODES: ReadonlyMap<string, string> = new Map([
  [',', 'Comma'],
  ['.', 'Period'],
  ['=', 'Equal'],
  ['-', 'Minus'],
  ['numpadadd', 'NumpadAdd'],
  ['numpadsubtract', 'NumpadSubtract']
])

function keyToCode(key: string): string {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`
  if (/^\d$/.test(key)) return `Digit${key}`
  if (/^f\d+$/i.test(key)) return key.toUpperCase()
  return KEY_CODES.get(key) ?? key
}
