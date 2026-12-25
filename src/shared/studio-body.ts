/**
The texts the studio writes into the code of a plugin and knows again when it opens the file: the
generator writes them, the parser finds the user's own code by them
*/

/**
The first lines of a plugin's code, and its last
*/
export const BODY_START = "(() => {\n    'use strict';"
export const BODY_END = '})();'

/**
What stands before the constants the parameters are read into
*/
export const PARAMETERS_COMMENT = '    // Parse plugin parameters'

/**
The line declaring `constant` as the parameters of the plugin `name` stands for
*/
export const parametersLine = (constant: string, name: string): string =>
  `    const ${constant} = PluginManager.parameters(${name});`

/**
The lines around the constants raw mode adds for new parameters
*/
export const ADDED_PARAMETERS = '    // --- New parameters (added by MZ Plugin Studio) ---'
export const ADDED_PARAMETERS_END = '    // --- End new parameters ---'

/**
What stands before the commands, and in each one below its arguments
*/
export const COMMANDS_COMMENT = '    // Register plugin commands'
export const COMMAND_TODO = '        // TODO: Implement command logic'
export const ARGUMENTS_COMMENT = '        // Parsed args available as: '

/**
What stands before the plugin's code, on the first line below the studio's own
*/
export const CUSTOM_CODE_MARKER = '    // ========== Custom Plugin Code =========='

/**
What stands there when the plugin has no code of its own
*/
export const NO_CUSTOM_CODE = '    // Custom plugin code goes here'

/**
The function that reads the plugin's name from its file, up to the fallback it is called with
*/
export const OWN_NAME_READER = [
  '((fallback) => {',
  '        // The name of this file, so that renaming the file breaks nothing',
  '        try {',
  "            const [url] = document.currentScript.src.split('#')[0].split('?');",
  "            const file = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));",
  "            return file.length > 3 && file.endsWith('.js') ? file.slice(0, -3) : fallback;",
  '        } catch (e) {',
  '            return fallback;',
  '        }',
  '    })('
].join('\n')

/**
Whether a parameter only divides others in the MZ editor: no code reads it
*/
export const isDivider = (name: string): boolean => name.includes('---') || name.includes('===')
