/**
The texts the studio writes into the code of a plugin and knows again when it opens the file: the
generator writes them, the parser finds the user's own code by them
*/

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
