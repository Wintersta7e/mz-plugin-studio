// The code editor's colours for each app theme: the editor's built-in theme with the colours changed
// that are under the 4.5:1 normal text needs on its background.
import type { editor } from 'monaco-editor'

export const DARK_EDITOR_THEME = 'studio-dark'

// The comment green and the regex pink read at 4.2:1, the red of a bracket without a partner at
// 3.1:1; that bracket gets the theme's own red for invalid code. On Linux the editor dims the number
// of an empty last line, to 1.8:1 in both themes: it gets the colour of the other line numbers
export const darkEditorTheme: editor.IStandaloneThemeData = {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '649151' },
    { token: 'regexp', foreground: 'ba719c' }
  ],
  colors: {
    'editorBracketHighlight.unexpectedBracket.foreground': '#f44747',
    'editorLineNumber.dimmedForeground': '#858585'
  }
}

export const LIGHT_EDITOR_THEME = 'studio-light'

// The green of brackets inside other brackets reads at 3.9:1, the red of a bracket without a partner
// at 3.4:1; that bracket gets the theme's own red for invalid code here too
export const lightEditorTheme: editor.IStandaloneThemeData = {
  base: 'vs',
  inherit: true,
  rules: [],
  colors: {
    'editorBracketHighlight.foreground2': '#2b822b',
    'editorBracketHighlight.unexpectedBracket.foreground': '#cd3131',
    'editorLineNumber.dimmedForeground': '#237893'
  }
}

/**
The editor theme the hosts pass to the editor for the app's theme
*/
export function editorTheme(theme: 'dark' | 'light'): string {
  return theme === 'dark' ? DARK_EDITOR_THEME : LIGHT_EDITOR_THEME
}
