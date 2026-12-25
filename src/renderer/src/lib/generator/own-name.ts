import { OWN_NAME_READER } from '../../../../shared/studio-body'
import { escapeJSString } from './escape'

/**
The expression generated code gets its plugin's name from: the name of the file it runs from,
which is what RPG Maker MZ stores parameters and calls commands under. Where that cannot be read
(no page, or an address that is not a script file's) it is `pluginName`.
*/
const ownNameValue = (pluginName: string): string =>
  `${OWN_NAME_READER}'${escapeJSString(pluginName)}')`

/**
The line declaring `constant` as the name of the plugin the code runs in.
*/
export const ownNameDeclaration = (constant: string, pluginName: string): string =>
  `    const ${constant} = ${ownNameValue(pluginName)};`

/**
`code`, in either line ending, without the places that read the plugin's name from its file:
what is left names the plugin only where its own code does.
*/
export const withoutOwnName = (code: string, pluginName: string): string =>
  code.replaceAll('\r\n', '\n').replaceAll(ownNameValue(pluginName), '')
