// What the window and main may tell each other about the MCP server: no message has room for the
// access key. The compiler checks each type; at run time each check returns true.
import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  API,
  InvokeArgs,
  InvokeChannel,
  InvokeResult,
  McpConfigureChange,
  McpStatus
} from '../../src/shared/ipc-types'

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
        'mcp:status' | 'mcp:configure' | 'mcp:copy-connection'
      >(),
      expectTypeOf<TextField<McpConfigureChange>>().toEqualTypeOf<never>(),
      expectTypeOf<TextField<McpStatus>>().toEqualTypeOf<'state' | 'url' | 'error'>(),
      expectTypeOf<keyof McpStatus>().toEqualTypeOf<'state' | 'url' | 'error'>(),
      expectTypeOf<FreeTextField<Required<McpStatus>>>().toEqualTypeOf<'url' | 'error'>(),
      expectTypeOf<InvokeArgs<'mcp:status'>>().toEqualTypeOf<[]>(),
      expectTypeOf<InvokeResult<'mcp:status'>>().toEqualTypeOf<McpStatus>(),
      expectTypeOf<InvokeArgs<'mcp:configure'>>().toEqualTypeOf<[change: McpConfigureChange]>(),
      expectTypeOf<InvokeResult<'mcp:configure'>>().toEqualTypeOf<McpStatus>(),
      expectTypeOf<API['mcp']['copyConnection']>().toEqualTypeOf<() => Promise<void>>()
    ]
    process.stdout.write(`channel types checked ${String(checks.length)}\n`)

    expect(checks.every(Boolean)).toBe(true)
    expect(checks.length).toBeGreaterThan(0)
  })
})
