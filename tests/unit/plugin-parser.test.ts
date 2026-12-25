// Tests for PluginParser
// Note: plugin-parser.ts lives in src/main/services/ and imports types
// from ../../renderer/src/types/plugin via relative path. This works
// in Vitest's node environment.
import { describe, it, expect } from 'vitest'
import { PluginParser } from '../../src/main/services/plugin-parser'
import { compileCheck } from '../../src/main/services/syntax-check'
import { loadFixture } from '../golden/corpus/raw-mode'

const HELP_THEN_TAG = `/*:
 * @plugindesc Test plugin
 * @author Test
 * @help
 * This is help text.
 * It spans multiple lines.
 *
 * @param dummy
 * @type string
 */`

const HELP_LAST = `/*:
 * @plugindesc Test plugin
 * @help
 * This is help text.
 * It spans multiple lines.
 */

/*:ja
 * @plugindesc 説明
 * @help
 * ヘルプテキスト
 */`

const DESCRIPTION_LAST = `/*:
 * @author Test
 * @plugindesc Last description
 */

/*:ja
 * @plugindesc 最後の説明
 */`

describe('pluginParser: parseMeta', () => {
  it('parses minimal plugin with @plugindesc and @author', () => {
    const content = `/*:
 * @plugindesc A simple test plugin
 * @author TestAuthor
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result).toMatchObject({
      meta: { description: 'A simple test plugin', author: 'TestAuthor' },
      parameters: [],
      commands: []
    })
  })

  it('parses @target and @url', () => {
    const content = `/*:
 * @target MZ
 * @plugindesc Test plugin
 * @author Test
 * @url https://example.com
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.meta.target).toBe('MZ')
    expect(result.meta.url).toBe('https://example.com')
  })

  it('parses @base dependencies', () => {
    const content = `/*:
 * @plugindesc Test plugin
 * @author Test
 * @base Synthetic_CoreBase
 * @base AnotherPlugin
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.meta.dependencies).toStrictEqual(['Synthetic_CoreBase', 'AnotherPlugin'])
  })

  it('parses @orderAfter', () => {
    const content = `/*:
 * @plugindesc Test plugin
 * @author Test
 * @orderAfter Synthetic_CoreBase
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.meta.orderAfter).toStrictEqual(['Synthetic_CoreBase'])
  })

  it('parses @help text when followed by another tag', () => {
    const result = PluginParser.parsePlugin(HELP_THEN_TAG)

    expect(result.meta.help).toContain('This is help text.')
    expect(result.meta.help).toContain('It spans multiple lines.')
  })

  it('reads @help written as the last tag of a block', () => {
    const result = PluginParser.parsePlugin(HELP_LAST)

    expect(result.meta).toMatchObject({
      help: 'This is help text.\nIt spans multiple lines.',
      localizations: { ja: { help: 'ヘルプテキスト' } }
    })
  })

  it('reads @plugindesc written as the last tag of a block', () => {
    const result = PluginParser.parsePlugin(DESCRIPTION_LAST)

    expect(result.meta).toMatchObject({
      description: 'Last description',
      localizations: { ja: { description: '最後の説明' } }
    })
  })

  it('reads the help of a fixture plugin that writes @help last', () => {
    expect(loadFixture('Fixture_Generated.js').meta.help).toBe('Generated from a fixed definition.')
  })

  it('uses filename for plugin name when provided', () => {
    const content = `/*:
 * @plugindesc Test plugin
 * @author Test
 */`
    const result = PluginParser.parsePlugin(content, 'MyPlugin.js')

    expect(result.meta.name).toBe('MyPlugin')
  })
})

const STRING_PARAMETER = `/*:
 * @param greeting
 * @text Greeting Text
 * @desc The greeting to display
 * @type string
 * @default Hello
 */`

const NUMBER_PARAMETER = `/*:
 * @param speed
 * @text Speed
 * @desc Movement speed
 * @type number
 * @min 1
 * @max 100
 * @decimals 2
 * @default 10
 */`

const BOOLEAN_PARAMETER = `/*:
 * @param enabled
 * @text Enabled
 * @type boolean
 * @on Yes
 * @off No
 * @default true
 */`

const SELECT_PARAMETER = `/*:
 * @param difficulty
 * @text Difficulty
 * @type select
 * @option Easy
 * @value easy
 * @option Medium
 * @value medium
 * @option Hard
 * @value hard
 * @default medium
 */`

const STRUCT_PARAMETER = `/*:
 * @param settings
 * @text Settings
 * @type struct<GameSettings>
 * @default {}
 */`

const ARRAY_PARAMETER = `/*:
 * @param enemies
 * @text Enemy List
 * @type struct<Enemy>[]
 * @default []
 */`

const FILE_PARAMETER = `/*:
 * @param bgImage
 * @text Background Image
 * @type file
 * @dir img/pictures
 * @default
 */`

const NESTED_PARAMETERS = `/*:
 * @param parentParam
 * @text Parent
 * @type string
 * @default test
 *
 * @param childParam
 * @text Child
 * @type number
 * @parent parentParam
 * @default 0
 */`

const MULTIPLE_PARAMETERS = `/*:
 * @param name
 * @text Name
 * @type string
 * @default John
 *
 * @param age
 * @text Age
 * @type number
 * @default 25
 *
 * @param active
 * @text Active
 * @type boolean
 * @default true
 */`

describe('pluginParser: parseParameters', () => {
  it('parses string parameter', () => {
    const result = PluginParser.parsePlugin(STRING_PARAMETER)

    expect(result.parameters).toMatchObject([
      {
        name: 'greeting',
        text: 'Greeting Text',
        desc: 'The greeting to display',
        type: 'string',
        default: 'Hello'
      }
    ])
  })

  it('parses number parameter with min/max/decimals', () => {
    const result = PluginParser.parsePlugin(NUMBER_PARAMETER)

    expect(result.parameters).toMatchObject([
      { type: 'number', min: 1, max: 100, decimals: 2, default: 10 }
    ])
  })

  it('parses boolean parameter with @on/@off', () => {
    const result = PluginParser.parsePlugin(BOOLEAN_PARAMETER)

    expect(result.parameters).toMatchObject([
      { type: 'boolean', default: true, onLabel: 'Yes', offLabel: 'No' }
    ])
  })

  it('parses select parameter with options', () => {
    const result = PluginParser.parsePlugin(SELECT_PARAMETER)

    expect(result.parameters.map((p) => [p.type, p.options])).toStrictEqual([
      [
        'select',
        [
          { value: 'easy', text: 'Easy' },
          { value: 'medium', text: 'Medium' },
          { value: 'hard', text: 'Hard' }
        ]
      ]
    ])
  })

  it('parses struct parameter', () => {
    const result = PluginParser.parsePlugin(STRUCT_PARAMETER)

    expect(result.parameters).toMatchObject([{ type: 'struct', structType: 'GameSettings' }])
  })

  it('parses array parameter', () => {
    const result = PluginParser.parsePlugin(ARRAY_PARAMETER)

    expect(result.parameters).toMatchObject([
      { type: 'array', arrayType: 'struct', structType: 'Enemy' }
    ])
  })

  it('parses file parameter with @dir', () => {
    const result = PluginParser.parsePlugin(FILE_PARAMETER)

    expect(result.parameters).toMatchObject([{ type: 'file', dir: 'img/pictures' }])
  })

  it('parses nested parameters with @parent', () => {
    const result = PluginParser.parsePlugin(NESTED_PARAMETERS)

    expect(result.parameters).toMatchObject([{}, { parent: 'parentParam' }])
  })

  it('parses multiple parameters', () => {
    const result = PluginParser.parsePlugin(MULTIPLE_PARAMETERS)

    expect(result.parameters.map((p) => p.name)).toStrictEqual(['name', 'age', 'active'])
  })
})

describe('pluginParser: parseCommands', () => {
  it('parses a command with arguments', () => {
    const content = `/*:
 * @command ShowMessage
 * @text Show Message
 * @desc Displays a message on screen
 *
 * @arg message
 * @text Message Text
 * @type string
 * @default Hello World
 *
 * @arg duration
 * @text Duration
 * @type number
 * @default 60
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.commands).toMatchObject([
      {
        name: 'ShowMessage',
        text: 'Show Message',
        desc: 'Displays a message on screen',
        args: [{ name: 'message' }, { name: 'duration' }]
      }
    ])
  })

  it('parses multiple commands', () => {
    const content = `/*:
 * @command CmdA
 * @text Command A
 * @desc First command
 *
 * @command CmdB
 * @text Command B
 * @desc Second command
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.commands.map((c) => c.name)).toStrictEqual(['CmdA', 'CmdB'])
  })
})

describe('pluginParser: parseStructs', () => {
  it('parses struct definitions', () => {
    const content = `/*:
 * @plugindesc Test
 * @author Test
 */

/*~struct~Position:
 * @param x
 * @text X
 * @type number
 * @default 0
 *
 * @param y
 * @text Y
 * @type number
 * @default 0
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.structs).toMatchObject([
      { name: 'Position', parameters: [{ name: 'x' }, { name: 'y' }] }
    ])
  })

  it('reads a translated struct block as a translation, not a second struct', () => {
    const content = `/*:
 * @param origin
 * @type struct<Position>
 */

/*~struct~Position:
 * @param x
 * @text X
 * @type number
 */

/*~struct~Position:ja
 * @param x
 * @text 横
 * @type number
 */

/*~struct~Position:zh
 * @param x
 * @text 横坐标
 * @type number
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.structs.map((s) => s.name)).toStrictEqual(['Position'])
    expect(result.structs.map((struct) => struct.parameters.map((p) => p.text))).toStrictEqual([
      ['X']
    ])
  })
})

describe('pluginParser: main block by rule', () => {
  it('reads parameters and commands from the bare block when a Japanese block comes first', () => {
    const content = `/*:ja
 * @plugindesc 説明
 * @param speed
 * @text 速さ
 * @type number
 *
 * @command Run
 * @text 実行
 */

/*:
 * @plugindesc Description
 * @param speed
 * @text Speed
 * @type number
 *
 * @command Run
 * @text Run now
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.meta.description).toBe('Description')
    expect(result.parameters.map((p) => p.text)).toStrictEqual(['Speed'])
    expect(result.commands.map((c) => c.text)).toStrictEqual(['Run now'])
    expect(result.meta.localizations).toStrictEqual({ ja: { description: '説明', help: '' } })
  })

  it('takes a command text and description from before its first argument', () => {
    const content = `/*:
 * @command Run
 *
 * @arg speed
 * @text Speed
 * @desc How fast.
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.commands).toMatchObject([{ text: 'Run', desc: '', args: [{ text: 'Speed' }] }])
  })

  it('keeps code between annotation blocks in the code body', () => {
    const content = `/*:
 * @plugindesc Test
 */
var before = 1;
/*~struct~Pos:
 * @param x
 */
var after = 2;`
    const result = PluginParser.parsePlugin(content)

    expect(result.codeBody).toBe('var before = 1;\n\nvar after = 2;')
  })
})

describe('pluginParser: compact format', () => {
  it('parses compact single-line parameter format', () => {
    const content = `/*:
 * @param mySwitch @text My Switch @type switch @default 0
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.parameters).toMatchObject([
      { name: 'mySwitch', text: 'My Switch', type: 'switch' }
    ])
  })
})

describe('pluginParser: code body extraction', () => {
  it('extracts IIFE-wrapped code body', () => {
    const content = `/*:
 * @plugindesc Test
 * @author Test
 */

(() => {
    'use strict';
    console.log('hello');
})();`
    const result = PluginParser.parsePlugin(content)

    expect(result.codeBody).toContain('(() => {')
    expect(result.customCode).toContain('console.log')
  })

  it('returns empty customCode for empty plugin', () => {
    const content = `/*:
 * @plugindesc Test
 * @author Test
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.customCode).toBe('')
  })
})

describe('pluginParser: multi-language headers', () => {
  it('parses localized headers', () => {
    const content = `/*:
 * @plugindesc English description
 * @author Test
 */

/*:ja
 * @plugindesc 日本語の説明
 * @help
 * ヘルプテキスト
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.meta).toMatchObject({
      description: 'English description',
      localizations: { ja: { description: '日本語の説明' } }
    })
  })
})

describe('pluginParser: edge cases', () => {
  it('handles malformed input without crashing', () => {
    expect(() => PluginParser.parsePlugin('')).not.toThrow()
    expect(() => PluginParser.parsePlugin('not a plugin')).not.toThrow()
    expect(() => PluginParser.parsePlugin('/* unclosed comment')).not.toThrow()

    for (const input of ['', 'not a plugin', '/* unclosed comment']) {
      const result = PluginParser.parsePlugin(input)

      expect(result.parameters).toStrictEqual([])
      expect(result.commands).toStrictEqual([])
    }
  })

  it('handles plugin with no header comment', () => {
    const result = PluginParser.parsePlugin('console.log("hello");')

    expect(result).toMatchObject({ parameters: [], commands: [] })
  })

  it('generates unique IDs for each element', () => {
    const content = `/*:
 * @param a
 * @type string
 * @default x
 *
 * @param b
 * @type string
 * @default y
 */`
    const result = PluginParser.parsePlugin(content)

    expect(new Set(result.parameters.map((p) => p.id)).size).toBe(2)
  })
})

// COV-12: parseParameters edge cases
describe('pluginParser: parseParameters edge cases', () => {
  it('maps @type num to number', () => {
    const content = `/*:
 * @param speed
 * @type num
 * @default 5
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.parameters).toMatchObject([{ type: 'number' }])
  })

  it('maps @type bool to boolean', () => {
    const content = `/*:
 * @param flag
 * @type bool
 * @default true
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.parameters).toMatchObject([{ type: 'boolean' }])
  })

  it('maps @type string[] to array with arrayType string', () => {
    const content = `/*:
 * @param items
 * @type string[]
 * @default []
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.parameters).toMatchObject([{ type: 'array', arrayType: 'string' }])
  })

  it('preserves rawType for struct<Name> types', () => {
    const content = `/*:
 * @param pos
 * @type struct<Position>
 * @default {}
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.parameters).toMatchObject([
      { type: 'struct', structType: 'Position', rawType: 'struct<Position>' }
    ])
  })

  it('parses compact format with options on one line', () => {
    const content = `/*:
 * @param mode @text Mode @type select @option Easy @value easy @option Hard @value hard @default easy
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.parameters).toMatchObject([{ type: 'select', options: [{ text: 'Easy' }, {}] }])
  })
})

const SELECT_ARGUMENT = `/*:
 * @command SetDiff
 * @text Set Difficulty
 *
 * @arg difficulty
 * @text Difficulty
 * @type select
 * @option Easy
 * @value easy
 * @option Normal
 * @value normal
 * @default normal
 */`

// COV-13: parseCommands/parseArgs edge cases
describe('pluginParser: parseCommands/parseArgs edge cases', () => {
  it('parses boolean arg with @on and @off', () => {
    const content = `/*:
 * @command Toggle
 * @text Toggle Thing
 *
 * @arg visible
 * @text Visible
 * @type boolean
 * @on Show
 * @off Hide
 * @default true
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.commands).toMatchObject([
      { args: [{ type: 'boolean', onLabel: 'Show', offLabel: 'Hide', default: true }] }
    ])
  })

  it('parses file arg with @require', () => {
    const content = `/*:
 * @command SetImage
 * @text Set Image
 *
 * @arg image
 * @text Image File
 * @type file
 * @dir img/pictures
 * @require 1
 * @default
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.commands).toMatchObject([
      { args: [{ type: 'file', dir: 'img/pictures', require: true }] }
    ])
  })

  it('parses struct type arg', () => {
    const content = `/*:
 * @command Configure
 * @text Configure
 *
 * @arg settings
 * @text Settings
 * @type struct<Config>
 * @default {}
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.commands).toMatchObject([{ args: [{ type: 'struct', structType: 'Config' }] }])
  })

  it('parses select arg with options', () => {
    const result = PluginParser.parsePlugin(SELECT_ARGUMENT)

    expect(result.commands).toMatchObject([
      { args: [{ type: 'select', options: [{ value: 'easy' }, { value: 'normal' }] }] }
    ])
  })

  it('parses number arg with min/max/decimals', () => {
    const content = `/*:
 * @command SetValue
 * @text Set Value
 *
 * @arg value
 * @text Value
 * @type number
 * @min 0
 * @max 100
 * @decimals 2
 * @default 50
 */`
    const result = PluginParser.parsePlugin(content)

    expect(result.commands).toMatchObject([
      { args: [{ type: 'number', min: 0, max: 100, decimals: 2 }] }
    ])
  })
})

const HEADER = `/*:
 * @plugindesc Test
 * @author Test
 */
`
const WRAPPED = `(() => {
    'use strict';
    Game_Map.prototype.extra = function() {
        return 1;
    };
})();`
const INNER = `'use strict';
Game_Map.prototype.extra = function() {
    return 1;
};`

// COV-11: extractCustomCode
describe('pluginParser: extractCustomCode', () => {
  it('extracts code after custom code marker comment', () => {
    const content = `/*:
 * @plugindesc Test
 * @author Test
 */

(() => {
    'use strict';
    const params = PluginManager.parameters('Test');
    const speed = Number(params['speed'] || 5);

    // Custom plugin code
    Game_Actor.prototype.myMethod = function() {
        return speed;
    };
})();`
    const result = PluginParser.parsePlugin(content)

    expect(result.customCode).toContain('Game_Actor.prototype.myMethod')
  })

  it('extracts code after registerCommand block', () => {
    const content = `/*:
 * @plugindesc Test
 * @author Test
 *
 * @command DoThing
 */

(() => {
    'use strict';
    const PLUGIN_NAME = 'Test';
    PluginManager.registerCommand(PLUGIN_NAME, 'DoThing', function(args) {
        // command logic
    });

    // Post-command extension
    Scene_Map.prototype.update = function() {};
})();`
    const result = PluginParser.parsePlugin(content)

    // customCode should contain the post-command code or at least the full inner body
    expect(result.customCode).toContain('Scene_Map.prototype.update')
  })

  it('unwraps traditional function IIFE variant', () => {
    const content = `/*:
 * @plugindesc Test
 * @author Test
 */

(function() {
    'use strict';
    // Custom implementation
    var MyPlugin = {};
    MyPlugin.init = function() { return true; };
})();`
    const result = PluginParser.parsePlugin(content)

    expect(result.codeBody).toContain('(function()')
    // inner content should have been extracted into customCode
    expect(result.customCode).toContain('MyPlugin.init')
  })

  it.each([
    ['line comments', '// Header.js\n// What the plugin does\n\n'],
    ['a block comment', '/*!\n * Header.js\n * Released under the MIT License.\n */\n\n']
  ])('unwraps the wrapper written after %s', (_what, comment) => {
    const result = PluginParser.parsePlugin(`${comment}${HEADER}\n${WRAPPED}`)

    expect(result.customCode).toBe(INNER)
  })

  it('keeps the whole body when an unclosed block comment comes before the wrapper', () => {
    const result = PluginParser.parsePlugin(`${HEADER}\n/* unclosed\n${WRAPPED}`)

    expect(result.customCode).toBe(`/* unclosed\n${WRAPPED}`)
  })

  it('keeps no code when the body ends with its last command', () => {
    const content = `${HEADER}
(() => {
    'use strict';
    const params = PluginManager.parameters('Test');
    PluginManager.registerCommand('Test', 'DoThing', args => {
        console.log(params, args);
    });
})();`

    expect(PluginParser.parsePlugin(content).customCode).toBe('')
  })

  it('keeps no code when the body ends with its parameter read', () => {
    const content = `${HEADER}\n(() => {\n    const params = PluginManager.parameters('Test');})();`

    expect(PluginParser.parsePlugin(content).customCode).toBe('')
  })
})

const codeOf = (text: string): string | undefined => PluginParser.parsePlugin(text).customCode

describe('pluginParser: code after the last command', () => {
  it.each([
    ['a semicolon and a line end', '});\n'],
    ['a semicolon and the code on its line', '});'],
    ['a semicolon, a space and the code on its line', '}); '],
    ['no semicolon and a line end', '})\n'],
    ['no semicolon and an indented line', '})\n    '],
    ['no semicolon and an empty line', '})\n\n    '],
    ['a semicolon on a line of its own', '})\n;\n'],
    ['a comma and the code on its line', '}),'],
    ['the end of the block it stands in', '})\n}\n'],
    ['a semicolon and the end of its block on one line', '});}'],
    ['a semicolon and the end of its block on the next line', '});\n}\n']
  ])('keeps the first letter of the code after a last command with %s', (_what, end) => {
    const after = 'after.x()'
    const block = /\}\s*$/.test(end) ? 'if (a) { ' : ''
    const content = `${HEADER}
(() => {
    ${block}PluginManager.registerCommand('Test', 'DoThing', () => { run() ${end}${after}
})()
`

    expect(codeOf(content)).toBe(after)
    expect(codeOf(content.replaceAll('\n', '\r\n'))).toBe(after)
  })

  it.each([
    ['on its line', '});'],
    ['on the next line', '});\n']
  ])('keeps a block whole that begins the code %s', (_where, end) => {
    const block = '{ after.x() }'
    const content = `${HEADER}
PluginManager.registerCommand('Test', 'DoThing', () => { run() ${end}${block}
`

    expect(codeOf(content)).toBe(block)
    expect(codeOf(content.replaceAll('\n', '\r\n'))).toBe(block)
  })
})

const COMMAND = "PluginManager.registerCommand('Test', 'DoThing', () => { run() })"
const BRACKETS_IN_LITERALS = [
  "text('})();')",
  "text(`})(); ${'}'}`)",
  String.raw`text(/[}\])]\)\(/)`,
  'text() // })();',
  '/* }(); */ text()'
].join('\n')

/**
The custom code of a file with this code; both results when the kind of line end changes it.
*/
function customCodeOf(code: string): string | undefined {
  const content = `${HEADER}\n${code}\n`
  const custom = codeOf(content)
  const fromCrlf = codeOf(content.replaceAll('\n', '\r\n'))?.replaceAll('\r\n', '\n')
  return fromCrlf === custom ? custom : `LF: ${custom ?? ''}\nCRLF: ${fromCrlf ?? ''}`
}

describe('pluginParser: literals and comments inside the last command', () => {
  it.each([
    ['an apostrophe in a line comment', "// don't"],
    ['an apostrophe in a block comment', "/* don't */"],
    ['a closing brace in a comment', '// }'],
    ['an opening brace in a comment', '// {'],
    ['a quote in a regular expression', "run(/'/)"],
    ['a brace in a regular expression', 'run(/[}]/)'],
    ['a brace in a string', "run('}')"],
    ['a brace in a template literal', "run(`}${'{'}`)"]
  ])('finds the end of a command with %s', (_what, line) => {
    const command = `PluginManager.registerCommand('Test', 'DoThing', () => {\n    ${line}\n  });`

    expect(customCodeOf(`(() => {\n  ${command}\n  after()\n})();`)).toBe('after()')
    expect(customCodeOf(`${command}\nafter()`)).toBe('after()')
  })
})

describe('pluginParser: the function around the code', () => {
  const HOLDING_ONLY: [string, string, string][] = [
    ['(function () {…})()', '(function () {', '})();'],
    ['(() => {…})() with no semicolon', '(() => {', '})()'],
    ['(function () {…}())', '(function () {', '}());'],
    ['!function () {…}()', '!function () {', '}();'],
    ['+function () {…}()', '+function () {', '}();'],
    ['void function () {…}()', 'void function () {', '}();'],
    ['(function () {…}).call(this)', '(function () {', '}).call(this);'],
    ['(function () {…}).apply(this)', '(function () {', '}).apply(this);'],
    ['(function () {…}.call(this))', '(function () {', '}.call(this));']
  ]

  it.each(HOLDING_ONLY)('leaves nothing of %s behind', (_form, open, close) => {
    const inner = '(() => { inner() })()'
    const codes: [string, string][] = [
      [`\n  ${COMMAND};\n  after()\n`, 'after()'],
      [`${COMMAND};after()`, 'after()'],
      [`\n  ${COMMAND};\n`, ''],
      ['\n  after()\n', 'after()'],
      [`\n  if (a) {\n    ${COMMAND};\n  }\n  after()\n`, 'after()'],
      [`\n  ${COMMAND};\n${BRACKETS_IN_LITERALS}\n`, BRACKETS_IN_LITERALS],
      [`\n  ${COMMAND};\n  ${inner}\n`, inner]
    ]

    expect(codes.map(([code]) => customCodeOf(open + code + close))).toStrictEqual(
      codes.map(([, custom]) => custom)
    )
  })

  it.each([
    ['is given values', '(function ($, ns) {', '})($, window.Ns || (window.Ns = {}));'],
    ['is given another this', '(function () {', '}).call(Test);'],
    ['has a name', '(function main() {', '})();'],
    ['is an async arrow function', '(async () => {', '})();'],
    ['is an async function', '(async function () {', '})();'],
    ['is an arrow function with one name', '(ns => {', '})(Test);']
  ])('keeps the function whole when it %s', (_what, open, close) => {
    expect(customCodeOf(`${open}\n  ${COMMAND};\n  after()\n${close}`)).toBe(
      `${open}\n  after()\n${close}`
    )
    expect(customCodeOf(`${open}\n  // Custom code\n  after()\n${close}`)).toBe(
      `${open}\n// Custom code\n  after()\n${close}`
    )
    expect(customCodeOf(`${open}\n  ${COMMAND};\n${close}`)).toBe('')
    expect(customCodeOf(`${open}\n  after()\n${close}`)).toBe(`${open}\n  after()\n${close}`)
  })
})

describe('pluginParser: code beside the function around the code', () => {
  it('keeps the code after the function, and the function when both hold code', () => {
    expect(customCodeOf(`(() => {\n  ${COMMAND};\n})();\nlast()`)).toBe('last()')
    expect(customCodeOf(`(() => {\n  ${COMMAND};\n})()\nlast()`)).toBe('last()')
    expect(customCodeOf(`(() => {\n  ${COMMAND};\n  after()\n})();\nlast()`)).toBe(
      '(() => {\n  after()\n})();\nlast()'
    )
    expect(customCodeOf(`(() => {\n  ${COMMAND};\n  after()\n})(); // The end`)).toBe(
      'after()\n// The end'
    )
  })

  it('reads two functions one after the other apart', () => {
    const second = '!function () {\n  second()\n}();'

    expect(customCodeOf(`(() => {\n  ${COMMAND};\n})();\n${second}`)).toBe(second)
    expect(customCodeOf(`(() => {\n  ${COMMAND};\n  after()\n})();\n${second}`)).toBe(
      `(() => {\n  after()\n})();\n${second}`
    )
    expect(
      customCodeOf(`(() => {\n  first()\n})();\n(() => {\n  ${COMMAND};\n  after()\n})();`)
    ).toBe('after()')
    expect(customCodeOf('(() => {\n  first()\n})();\n(() => {\n  last()\n})();')).toBe(
      '(() => {\n  first()\n})();\n(() => {\n  last()\n})();'
    )
  })

  it.each([
    ['a statement', 'var Test = {};'],
    ['a function', 'function test() { run() }'],
    ["'use strict'", "'use strict';"]
  ])('leaves nothing of the function behind after %s', (_what, before) => {
    expect(customCodeOf(`${before}\n(() => {\n  ${COMMAND};\n  after()\n})();`)).toBe('after()')
  })

  it.each([
    ['another call of its result', '(() => {\n  first()\n})()();'],
    ['a value that is used', '(() => {\n  first()\n})() || last();'],
    ['a function that is not called', '(() => {\n  first()\n});'],
    ['a call that is not closed', '(() => {\n  first()\n})('],
    ['a bracket that is not closed', '(function () {\n  first()\n}();'],
    ['an empty function', '(() => {})();']
  ])('keeps the code as it is with %s', (_what, code) => {
    expect(customCodeOf(code)).toBe(code)
  })

  it('takes the function off code whose own brackets do not pair up', () => {
    expect(customCodeOf('(() => {\n  if (a) {\n    after()\n})();')).toBe('if (a) {\n  after()')
  })
})

const REST = '\nafter()'
// A block around the last command, and what is left of it
const BLOCKS: [string, string, string][] = [
  ['a function', `function f() {\n  ${COMMAND};\n}\nf()`, 'function f() {\n}\nf()'],
  [
    'a method given to a prototype',
    `Test.prototype.start = function () {\n  ${COMMAND};\n};${REST}`,
    `Test.prototype.start = function () {\n};${REST}`
  ],
  [
    'a method of a class',
    `class Test {\n  one() { two() }\n  start() {\n    ${COMMAND};\n  }\n}${REST}`,
    `class Test {\n  one() { two() }\n  start() {\n  }\n}${REST}`
  ],
  [
    'a method of an object',
    `const Test = {\n  one: 1,\n  start() {\n    ${COMMAND};\n  }\n};${REST}`,
    `const Test = {\n  one: 1,\n  start() {\n  }\n};${REST}`
  ],
  [
    'an arrow function kept in a const',
    `const f = () => {\n  ${COMMAND};\n};\nf()`,
    'const f = () => {\n};\nf()'
  ],
  ['a function given to a call', `f(() => {\n  ${COMMAND};\n});${REST}`, `f(() => {\n});${REST}`],
  ['if', `if (a) {\n  ${COMMAND};\n}${REST}`, 'after()'],
  ['a block alone', `{\n  ${COMMAND};\n}${REST}`, 'after()'],
  ['if with else', `if (a) {\n  ${COMMAND};\n} else {\n  b()\n}`, 'if (a) {\n} else {\n  b()\n}'],
  ['else', `if (a) {\n  b()\n} else {\n  ${COMMAND};\n}`, 'if (a) {\n  b()\n} else {\n}'],
  ['try', `try {\n  ${COMMAND};\n} catch (e) {\n  b()\n}`, 'try {\n} catch (e) {\n  b()\n}'],
  ['do', `do {\n  ${COMMAND};\n} while (a())`, 'do {\n} while (a())'],
  [
    'two blocks',
    `if (a) {\n  if (b) {\n    ${COMMAND};\n  }\n}${REST}`,
    `if (a) {\n  if (b) {\n  }\n}${REST}`
  ],
  [
    'code after the command in it',
    `if (a) {\n  ${COMMAND};\n  more()\n}${REST}`,
    `if (a) {\n  more()\n}${REST}`
  ],
  [
    'code before the command in it',
    `function f() {\n  const a = 1;\n  ${COMMAND};\n  more(a)\n}\nf()`,
    'function f() {\n  const a = 1;\n  more(a)\n}\nf()'
  ],
  ['a comment after the call', `if (a) {\n  ${COMMAND}; // Do\n}${REST}`, `// Do\n${REST}`],
  [
    'a comment after the call in a function',
    `function f() {\n  ${COMMAND}; // Do\n}\nf()`,
    'function f() {\n   // Do\n}\nf()'
  ],
  [
    'a comment before the call on its line',
    `function f() { // Do\n  ${COMMAND}; more()\n}\nf()`,
    'function f() { // Do\n   more()\n}\nf()'
  ],
  ['no semicolon', `function f() {\n  ${COMMAND}\n}\nf()`, 'function f() {\n}\nf()'],
  ['no line break', `function f(){${COMMAND};}f()`, 'function f(){}f()'],
  [
    'two commands',
    `function f() {\n  ${COMMAND};\n  more();\n  ${COMMAND};\n}\nf()`,
    'function f() {\n  more();\n}\nf()'
  ],
  ['two commands and a condition', `if (a) {\n  ${COMMAND};\n  ${COMMAND};\n}${REST}`, 'after()'],
  [
    'a condition with no brackets in it',
    `function f() {\n  if (a) ${COMMAND};\n  more()\n}\nf()`,
    'function f() {\n  if (a) ;\n  more()\n}\nf()'
  ],
  [
    'the engine named through window',
    `function f() {\n  window.${COMMAND};\n}\nf()`,
    'function f() {\n}\nf()'
  ],
  [
    'statements before it that end with their line',
    `a = b(1)\nfunction f() {\n  ${COMMAND}\n}\nf()`,
    'function f() {\n}\nf()'
  ],
  [
    'a condition before it with no brackets',
    `if (a) b = 1\nelse b = () => {\n  ${COMMAND}\n}${REST}`,
    `if (a) b = 1\nelse b = () => {\n}${REST}`
  ]
]

describe('pluginParser: the block around the last command', () => {
  it.each(BLOCKS)('keeps what the code needs of %s', (_form, code, custom) => {
    const kept = '(function ($) {'

    expect(customCodeOf(code)).toBe(custom)
    expect(customCodeOf(`(() => {\n${code}\n})();`)).toBe(custom)
    expect(customCodeOf(`${kept}\n${code}\n})(window);`)).toBe(
      custom.startsWith('//') || custom.startsWith('after')
        ? customCodeOf(`${kept}\n${COMMAND};\n${custom}\n})(window);`)
        : `${kept}\n${custom}\n})(window);`
    )
  })

  it.each([
    [
      'uses a value of the code before it',
      `const a = 1;\nfunction f() {\n  ${COMMAND};\n  g(a)\n}\nf()`
    ],
    [
      'keeps a method the code before it set',
      `const a = T.b;\nT.b = () => {\n  a();\n  ${COMMAND};\n};\nf()`
    ],
    [
      'is followed by a call of a function before it',
      `function g() { h() }\nfunction f() {\n  ${COMMAND};\n}\ng()`
    ],
    ['has the command as one value of several', `function f() {\n  if (a) ${COMMAND}, g()\n}\nf()`],
    ['is never closed', `function f() {\n  ${COMMAND};\nf()`],
    ['has a command that is never closed', `function f() {\n  ${COMMAND.slice(0, -1)};\n}\nf()`]
  ])('leaves code that does not compile when the block %s', (_what, code) => {
    const custom = customCodeOf(code)

    expect(custom?.split('\n').at(-1)).toBe(code.split('\n').at(-1))
    expect(compileCheck(`(() => {\n${custom ?? ''}\n})();`, 'Test.js')).not.toBeNull()
  })
})

describe('pluginParser: real-world plugin', () => {
  it('parses a full-featured plugin header', () => {
    const content = `/*:
 * @target MZ
 * @plugindesc A comprehensive battle system plugin that adds
 * various combat mechanics and customization options.
 * @author Example Author
 * @url https://example.com/plugin
 *
 * @base Synthetic_CoreBase
 * @orderAfter Synthetic_CoreBase
 *
 * @param General Settings
 * @text General Settings
 * @desc General plugin settings
 * @type string
 * @default
 *
 * @param battleSpeed
 * @text Battle Speed
 * @desc Speed of battle animations
 * @type number
 * @min 1
 * @max 10
 * @default 5
 * @parent General Settings
 *
 * @command SetBattleSpeed
 * @text Set Battle Speed
 * @desc Changes the battle speed at runtime
 *
 * @arg speed
 * @text Speed
 * @type number
 * @min 1
 * @max 10
 * @default 5
 *
 * @help
 * ============================================================================
 * Introduction
 * ============================================================================
 * This is the help section.
 *
 * @param helpEndMarker
 * @type string
 */`
    const result = PluginParser.parsePlugin(content, 'Synthetic_BattleCore.js')

    expect(result).toMatchObject({
      meta: { name: 'Synthetic_BattleCore', target: 'MZ', author: 'Example Author' },
      commands: [{ args: [{}] }]
    })
    expect(result.meta.dependencies).toContain('Synthetic_CoreBase')
    expect(result.meta.orderAfter).toContain('Synthetic_CoreBase')
    // +1 for helpEndMarker used to terminate the @help block
    expect(result.parameters.length).toBeGreaterThanOrEqual(3)
    expect(result.meta.help).toContain('Introduction')
  })
})
