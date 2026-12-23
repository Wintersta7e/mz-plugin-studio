// The command tab keeps each command's skeleton in the plugin code in step with the command's
// name, and writes each command and argument into the plugin code's annotations.
import { describe, it, expect, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { CommandBuilder } from '../../src/renderer/src/components/plugin/CommandBuilder'
import { CodePreview } from '../../src/renderer/src/components/preview/CodePreview'
import { generateCommandSkeleton } from '../../src/renderer/src/lib/generator'
import { getTemplate, getTemplatesByCategory } from '../../src/renderer/src/lib/generator/templates'
import { usePluginStore } from '../../src/renderer/src/stores'
import {
  createEmptyCommand,
  createEmptyPlugin,
  createEmptyStruct,
  type PluginStruct
} from '../../src/renderer/src/types/plugin'
import { resetStores } from './support/reset-stores'

// The generated plugin code the preview shows
const preview = (): string => {
  const editor = screen.getByTestId('monaco-editor')
  if (!(editor instanceof HTMLTextAreaElement)) throw new TypeError('the preview is no text area')
  return editor.value
}

// Waits until the preview holds every line given
const previewHolds = async (...lines: string[]): Promise<void> => {
  await waitFor(() => {
    expect(lines.filter((line) => !preview().includes(line))).toStrictEqual([])
  })
}

// Waits until the preview no longer holds the text
const previewDrops = async (text: string): Promise<void> => {
  await waitFor(() => {
    expect(preview()).not.toContain(text)
  })
}

// The select showing `text`: several selects share a name (each argument row's "Type")
const combobox = (text: string): HTMLElement => {
  const select = screen.getAllByRole('combobox').find((c) => c.textContent === text)
  if (select === undefined) throw new Error(`no select shows ${text}`)
  return select
}

function openCommandTab(structs: PluginStruct[] = []): UserEvent {
  usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), structs })
  const user = userEvent.setup()
  render(
    <>
      <CommandBuilder />
      <CodePreview />
    </>
  )
  return user
}

async function retype(user: UserEvent, field: HTMLElement, text: string): Promise<void> {
  await user.clear(field)
  await user.type(field, text)
}

async function pick(user: UserEvent, current: string, option: string): Promise<void> {
  await user.click(combobox(current))
  await user.click(await screen.findByRole('option', { name: option }))
}

// Adds a command with an argument named `mode` of the type `type`, and shows its details
async function addArgument(user: UserEvent, type: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Add Command' }))
  await user.click(screen.getByRole('button', { name: 'Add Argument' }))
  await retype(user, screen.getByPlaceholderText('argName'), 'mode')
  await pick(user, 'String', type)
  await user.click(screen.getByRole('button', { name: 'Details of mode' }))
}

describe('command skeleton', () => {
  beforeEach(resetStores)

  it.each(["Show$'", 'Show$`', 'Show$&', "It's", 'A\\B'])(
    'renaming a command to %s changes only its skeleton in the plugin code',
    (name) => {
      const command = { ...createEmptyCommand(), name: 'Show' }
      const rest = '\n\nfunction tick() { return 1; }\n'
      usePluginStore.getState().openPlugin({
        ...createEmptyPlugin(),
        commands: [command],
        customCode: generateCommandSkeleton(command) + rest
      })
      render(<CommandBuilder />)
      fireEvent.click(screen.getByText(command.text))
      fireEvent.change(screen.getByDisplayValue('Show'), { target: { value: name } })

      expect(usePluginStore.getState().plugin.customCode).toBe(
        generateCommandSkeleton({ ...command, name }) + rest
      )
    }
  )
})

const PLUGIN = 'QuestJournal'

/**
Opens a plugin with the commands called `names` and `customCode`; gives the open card's name field
of the command at `index`, and a reader of the custom code
*/
function openCommand(
  names: string[],
  customCode: string,
  index = 0
): { field: HTMLElement; code: () => string | undefined } {
  const plugin = createEmptyPlugin()
  usePluginStore.getState().openPlugin({
    ...plugin,
    meta: { ...plugin.meta, name: PLUGIN },
    commands: names.map((name) => ({ ...createEmptyCommand(), name, text: '' })),
    customCode
  })
  render(<CommandBuilder />)
  const cards = screen.getAllByRole('button', { expanded: false })
  fireEvent.click(cards[index] ?? cards[0] ?? document.body)
  return {
    field: screen.getByLabelText('Command Name'),
    code: () => usePluginStore.getState().plugin.customCode
  }
}

const rename = (field: HTMLElement, name: string): void => {
  fireEvent.change(field, { target: { value: name } })
}

/**
The code the command template `id` writes for the plugin's command called `commandName`
*/
function templateCode(
  id: string,
  commandName: string,
  values: Record<string, unknown> = {}
): string {
  const template = getTemplate(id)
  if (template === undefined) throw new Error(`no template ${id}`)
  return template.generate({ commandName, pluginName: PLUGIN, ...values })
}

const registration = (plugin: string, name: string): string =>
  `PluginManager.registerCommand(${plugin}, '${name}', function(args) {`

const templateCall = (name: string): string => registration(`'${PLUGIN}'`, name)

const skeleton = (name: string): string =>
  generateCommandSkeleton({ ...createEmptyCommand(), name })

// Each command template, with every way it writes its registration
const COMMAND_TEMPLATES: [string, Record<string, unknown>][] = [
  ['plugin-command-basic', { arg1Name: 'target' }],
  ['plugin-command-async', { waitType: 'setWaitMode' }],
  ['plugin-command-async', { waitType: 'waitCount', waitDuration: 60 }],
  ['plugin-command-async', { waitType: 'callback' }],
  ['plugin-command-validated', { validateActorId: true, errorHandling: 'warning' }]
]

describe('renaming a command an inserted template registers', () => {
  beforeEach(resetStores)

  it.each(COMMAND_TEMPLATES)('%s with %j: only the name it registers changes', (id, values) => {
    const inserted = templateCode(id, 'GiveReward', values)
    const { field, code } = openCommand(['GiveReward'], inserted)
    const parts = inserted.split(templateCall('GiveReward'))

    expect(parts).toHaveLength(2)

    rename(field, 'GiveGold')

    expect(code()).toBe(parts.join(templateCall('GiveGold')))
  })

  it('the cases above hold every command template', () => {
    expect([...new Set(COMMAND_TEMPLATES.map(([id]) => id))]).toStrictEqual(
      getTemplatesByCategory('plugin-command').map(({ id }) => id)
    )
  })

  it('the name stays where the code uses it in any other way', () => {
    const call = templateCall('Show')
    const others = [
      `// ${call}`,
      `/*\n${call}\n*/`,
      `const text = \`\n${call}\n\`;`,
      `${registration("'OtherPlugin'", 'Show')} });`,
      `PluginManager.registerCommand('${PLUGIN}', 'Show', (args) => {});`,
      `if (isOn) ${call} });`,
      `$gameTemp.${call} });`,
      `PluginManager.callCommand(this, '${PLUGIN}', 'Show', {});`
    ].join('\n')
    const { field, code } = openCommand(['Show'], `${others}\n${call}\n});\n${others}`)
    rename(field, 'Hide')

    expect(code()).toBe(`${others}\n${templateCall('Hide')}\n});\n${others}`)
  })

  it('a command registered twice is renamed in both places', () => {
    const inserted = templateCode('plugin-command-basic', 'Show')
    const { field, code } = openCommand(['Show'], [skeleton('Show'), inserted].join('\n\n'))
    rename(field, 'Hide')

    const renamed = inserted.replace(templateCall('Show'), () => templateCall('Hide'))

    expect(code()).toBe([skeleton('Hide'), renamed].join('\n\n'))
  })

  it('two commands of one name leave it alone, as it could be either', () => {
    const inserted = templateCode('plugin-command-basic', 'Show')
    const { field, code } = openCommand(['Show', 'Show'], inserted)
    rename(field, 'Hide')

    expect(code()).toBe(inserted)
  })
})

describe("typing a command's name past another command's", () => {
  beforeEach(resetStores)

  it.each([
    ['a skeleton', skeleton('Show')],
    ['a template', templateCode('plugin-command-basic', 'Show')]
  ])("leaves the other's registration by %s as it is", async (_by, other) => {
    expect.hasAssertions()

    const { field, code } = openCommand(['Show', 'New'], `${other}\n\n${skeleton('New')}`, 1)
    await retype(userEvent.setup(), field, 'ShowAll')

    expect(code()).toBe(`${other}\n\n${skeleton('ShowAll')}`)
  })

  it("leaves the other's registration as it is when the code registers only that one", async () => {
    expect.hasAssertions()

    const { field, code } = openCommand(['Show', 'New'], skeleton('Show'), 1)
    await retype(userEvent.setup(), field, 'ShowAll')

    expect(code()).toBe(skeleton('Show'))
  })

  it('a skeleton whose comments are gone is renamed without a look at the next one', () => {
    const written = `${registration('PLUGIN_NAME', 'New')}\n    first();\n});`
    const { field, code } = openCommand(['New', 'New'], [written, skeleton('New')].join('\n\n'))
    rename(field, 'Show')

    expect(code()).toBe([written.replace('New', 'Show'), skeleton('New')].join('\n\n'))

    rename(field, 'Hide')

    expect(code()).toBe([written.replace('New', 'Hide'), skeleton('New')].join('\n\n'))
  })

  it('the second of two new commands renames the second skeleton', () => {
    const filled = skeleton('New').replace('});', '    first();\n});')
    const { field, code } = openCommand(['New', 'New'], `${filled}\n\n${skeleton('New')}`, 1)
    rename(field, 'Show')

    expect(code()).toBe(`${filled}\n\n${skeleton('Show')}`)
  })
})

describe('command annotations', () => {
  beforeEach(resetStores)

  it('writes a new command and its number argument, and drops them when deleted', async () => {
    expect.hasAssertions()

    const user = openCommandTab()

    expect(screen.getByText('No commands defined')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add Command' }))

    expect(screen.queryByText('No commands defined')).not.toBeInTheDocument()

    await retype(user, screen.getByPlaceholderText('myCommand'), 'showBanner')
    await previewHolds(' * @command showBanner\n')

    await user.click(screen.getByRole('button', { name: 'Add Argument' }))
    await retype(user, screen.getByPlaceholderText('argName'), 'count')
    await previewHolds(' * @arg count\n')

    await user.click(screen.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'Number' }))
    await user.click(screen.getByRole('button', { name: 'Details of count' }))
    await user.type(screen.getByPlaceholderText('No min'), '1')
    await previewHolds(' * @type number\n', ' * @min 1\n')

    await user.click(screen.getByRole('button', { name: 'Remove count' }))
    await previewDrops('@arg count')

    expect(preview()).toContain(' * @command showBanner\n')

    await user.click(screen.getByRole('button', { name: /^Delete / }))
    await previewDrops('@command showBanner')

    expect(screen.getByText('No commands defined')).toBeInTheDocument()
  })

  it('writes the typed options of a select argument with their values', async () => {
    expect.hasAssertions()

    const user = openCommandTab()
    await addArgument(user, 'Select')
    await user.type(screen.getByPlaceholderText(/^option1\|Option 1/), 'a|A')
    await previewHolds(' * @type select\n', ' * @option A\n * @value a\n')
  })

  it('writes the typed options of a combo argument with their values', async () => {
    expect.hasAssertions()

    const user = openCommandTab()
    await addArgument(user, 'Combo')
    await user.type(screen.getByPlaceholderText(/^option1\|Option 1/), 'a|A')
    await previewHolds(' * @type combo\n', ' * @option A\n * @value a\n')
  })

  it.each([
    ['Hidden', 'hidden'],
    ['Map', 'map'],
    ['Location', 'location'],
    ['Icon', 'icon']
  ])('writes an argument of type %s as @type %s', async (label, type) => {
    expect.hasAssertions()

    const user = openCommandTab()
    await addArgument(user, label)
    await previewHolds(` * @arg mode\n * @text New Parameter\n * @type ${type}\n`)
  })

  it('writes a struct argument as the struct type it picks', async () => {
    expect.hasAssertions()

    const user = openCommandTab([{ ...createEmptyStruct(), name: 'Point' }])
    await addArgument(user, 'Struct')
    await pick(user, 'Select struct...', 'Point')
    await previewHolds(' * @type struct<Point>\n')
  })

  it('writes an array argument as an array of the element type it picks', async () => {
    expect.hasAssertions()

    const user = openCommandTab()
    await addArgument(user, 'Array')
    await pick(user, 'String', 'Number')
    await previewHolds(' * @type number[]\n')
  })

  it('writes an array argument of structs as an array of the struct type it picks', async () => {
    expect.hasAssertions()

    const user = openCommandTab([{ ...createEmptyStruct(), name: 'Point' }])
    await addArgument(user, 'Array')
    await pick(user, 'String', 'Struct')
    await pick(user, 'Select struct...', 'Point')
    await previewHolds(' * @type struct<Point>[]\n')
  })
})

// The field labelled `label` under the argument: the command's own field of that label comes first
function argumentField(label: string): HTMLElement {
  const field = screen.getAllByLabelText(label).at(1)
  if (field === undefined) throw new Error(`the argument has no field labelled ${label}`)
  return field
}

describe('command argument fields', () => {
  beforeEach(resetStores)

  it('writes the label and description typed under an argument, found by their labels', async () => {
    expect.hasAssertions()

    const user = openCommandTab()
    await addArgument(user, 'Number')
    await retype(user, argumentField('Display Label'), 'Count')
    await user.type(argumentField('Description'), 'How many')
    await previewHolds(' * @arg mode\n * @text Count\n', ' * @desc How many\n')
  })
})
