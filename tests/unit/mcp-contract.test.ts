// What the window and main may tell each other about the MCP server: no message has room for the
// access key. The compiler checks each type; at run time each check returns true. And what the server
// tells a client of its tools before the first call.
import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  API,
  EventArgs,
  InvokeArgs,
  InvokeChannel,
  InvokeResult,
  McpConfigureAnswer,
  McpConfigureChange,
  McpStatus
} from '../../src/shared/ipc-types'
import {
  MCP_INSTRUCTIONS,
  MCP_TOOL_DESCRIPTORS,
  MCP_TOOLS,
  type McpToolCall,
  type McpToolResult,
  type RENDERER_REFUSAL_KINDS
} from '../../src/shared/mcp-tools'

describe('messages about the MCP server, between the window and main', () => {
  it('have no room for the access key', () => {
    expect.assertions(2)

    /**
    The fields of `T`, or of each member of a union, that can hold text
    */
    type TextField<T> = T extends unknown
      ? { [K in keyof T]-?: [Extract<T[K], string>] extends [never] ? never : K }[keyof T]
      : never

    /**
    The fields of `T` that can hold any text at all, as a key would need
    */
    type FreeTextField<T> = T extends unknown
      ? { [K in keyof T]-?: string extends T[K] ? K : never }[keyof T]
      : never

    type McpChannel = Extract<InvokeChannel, `mcp:${string}`>

    const checks = [
      expectTypeOf<McpChannel>().toEqualTypeOf<
        'mcp:status' | 'mcp:configure' | 'mcp:copy-connection' | 'mcp:attach' | 'mcp:tool-result'
      >(),
      expectTypeOf<TextField<McpConfigureChange>>().toEqualTypeOf<never>(),
      expectTypeOf<TextField<McpStatus>>().toEqualTypeOf<'state' | 'url' | 'error'>(),
      expectTypeOf<keyof McpStatus>().toEqualTypeOf<'state' | 'url' | 'error'>(),
      expectTypeOf<
        Exclude<keyof McpConfigureAnswer, keyof McpStatus>
      >().toEqualTypeOf<'isCancelled'>(),
      expectTypeOf<FreeTextField<Required<McpStatus>>>().toEqualTypeOf<'url' | 'error'>(),
      expectTypeOf<InvokeArgs<'mcp:status'>>().toEqualTypeOf<[]>(),
      expectTypeOf<InvokeResult<'mcp:status'>>().toEqualTypeOf<McpStatus>(),
      expectTypeOf<InvokeArgs<'mcp:configure'>>().toEqualTypeOf<[change: McpConfigureChange]>(),
      expectTypeOf<InvokeResult<'mcp:configure'>>().toEqualTypeOf<McpConfigureAnswer>(),
      expectTypeOf<API['mcp']['copyConnection']>().toEqualTypeOf<() => Promise<void>>(),
      expectTypeOf<API['mcp']['attach']>().toEqualTypeOf<() => Promise<void>>(),
      // A call and its result hold a client's own texts, and nothing of the server beside them
      expectTypeOf<EventArgs<'mcp:tool-call'>>().toEqualTypeOf<[call: McpToolCall]>(),
      expectTypeOf<keyof McpToolCall>().toEqualTypeOf<'callId' | 'tool' | 'args'>(),
      expectTypeOf<InvokeArgs<'mcp:tool-result'>>().toEqualTypeOf<
        [callId: string, result: McpToolResult]
      >(),
      expectTypeOf<InvokeResult<'mcp:tool-result'>>().toBeVoid(),
      expectTypeOf<McpToolResult>().toEqualTypeOf<
        | { ok: true; value: Record<string, unknown> }
        | { ok: false; kind: (typeof RENDERER_REFUSAL_KINDS)[number]; message: string }
      >()
    ]
    process.stdout.write(`channel types checked ${String(checks.length)}\n`)

    expect(checks.every(Boolean)).toBe(true)
    expect(checks.length).toBeGreaterThan(0)
  })
})

describe('what the MCP tools say of themselves', () => {
  it.each(['get_studio_state', 'open_project_plugin', 'edit_plugin'] as const)(
    '%s tells what raw mode keeps, before an edit is refused for it',
    (tool) => {
      expect(MCP_TOOL_DESCRIPTORS[tool].description).toMatch(
        /raw mode an imported plugin keeps its code.*only after the user has turned raw mode off/
      )
    }
  )

  it.each(['get_studio_state', 'open_project_plugin', 'edit_plugin'] as const)(
    '%s tells that a new name does not reach the code in raw mode',
    (tool) => {
      expect(MCP_TOOL_DESCRIPTORS[tool].description).toMatch(
        /In raw mode .* new name of a parameter, a command or an argument does not reach the code, so one the code uses must keep its name until then\./
      )
    }
  )

  it.each([
    [
      'updateCommand',
      /^With raw mode off, a new name also replaces the old one where the custom code/
    ],
    [
      'updateParameter',
      /^With raw mode off, a new name also renames .*constant, but not where the custom code uses it\./
    ],
    ['updateCommandArg', /^A new name does not change where the custom code reads the argument\.$/]
  ])('edit_plugin tells what a new name in %s changes in the code, and when', (op, told) => {
    const { operations } = MCP_TOOL_DESCRIPTORS.edit_plugin.inputSchema.properties
    const form = operations.items?.oneOf?.find(({ properties }) => properties?.['op']?.const === op)

    expect(form?.description).toMatch(told)
  })

  it('get_plugin tells that the custom code of an imported plugin can be a part, and where the rest is', () => {
    expect(MCP_TOOL_DESCRIPTORS.get_plugin.description).toMatch(
      /custom code of an imported plugin can be only a part.*generate_code has the whole file/
    )
  })
})

describe('what a client shows a person of the MCP tools', () => {
  it('is a title of its own for each, and never the name in the protocol', () => {
    expect.assertions(2)

    const titles = MCP_TOOLS.map((tool) => MCP_TOOL_DESCRIPTORS[tool].title)

    expect(titles.filter((title) => !/^[A-Z][a-z]+(?: [a-z]+)+$/.test(title))).toStrictEqual([])
    expect(new Set(titles).size).toBe(MCP_TOOLS.length)
  })
})

describe('what the hints of the MCP tools let a client do without asking', () => {
  it('edit_plugin takes away and replaces, so it is no tool that only adds', () => {
    expect.assertions(2)

    const { annotations, inputSchema } = MCP_TOOL_DESCRIPTORS.edit_plugin
    const forms = inputSchema.properties.operations.items?.oneOf ?? []
    const replacing = forms.filter(({ properties }) =>
      /^(?:remove|set|update)/.test(properties?.['op']?.const ?? '')
    )
    process.stdout.write(`operations that replace ${String(replacing.length)}\n`)

    expect(replacing.length).toBeGreaterThan(0)
    expect(annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
  })

  it('no other tool but save_plugin takes anything away', () => {
    const destructive = MCP_TOOLS.filter(
      (tool) => MCP_TOOL_DESCRIPTORS[tool].annotations.destructiveHint
    )

    expect(destructive).toStrictEqual(['edit_plugin', 'save_plugin'])
  })
})

describe('what the MCP server says when a client connects', () => {
  it('is short, and says what the server is for', () => {
    expect.assertions(2)

    process.stdout.write(`instructions ${String(MCP_INSTRUCTIONS.length)} characters\n`)

    expect(MCP_INSTRUCTIONS.length).toBeLessThanOrEqual(1000)
    expect(MCP_INSTRUCTIONS).toMatch(/^[^.]*plugins for RPG Maker MZ/)
  })

  it('names tools there are, in the order of the work', () => {
    const named = MCP_INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []
    const tools = new Set<string>(MCP_TOOLS)

    expect(named.filter((name) => tools.has(name))).toStrictEqual(named)
    expect([...new Set(named)]).toStrictEqual([
      'get_studio_state',
      'open_project_plugin',
      'create_plugin',
      'get_plugin',
      'edit_plugin',
      'generate_code',
      'save_plugin'
    ])
  })
})
