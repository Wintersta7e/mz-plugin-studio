// The window's end of the MCP server: runs the tool calls main sends, one at a time, against the
// plugins open here, and answers each once. A tool never changes which tab is shown.
import log from 'electron-log/renderer'
import type {
  McpToolArgs,
  McpToolCall,
  McpToolName,
  McpToolResult
} from '../../../../shared/mcp-tools'
import {
  usePluginStore,
  useProjectStore,
  useSettingsStore,
  useTemplateStore,
  useUIStore
} from '../../stores'
import { userMessage } from '../utilities'
import { createPlugin, openProjectPlugin } from './edit-tools'
import { getStudioState } from './read-tools'

type Executor<T extends McpToolName> = (
  args: McpToolArgs[T]
) => McpToolResult | Promise<McpToolResult>

const failed = (message: string): McpToolResult => ({ ok: false, kind: 'failed', message })

const notYet = (tool: McpToolName) => (): McpToolResult =>
  failed(
    `This version of the studio cannot run ${tool} yet. Do not call it again; ask the user to do that step in the studio.`
  )

/**
What each tool does
@internal exported for tests
*/
export const MCP_EXECUTORS: { [T in McpToolName]: Executor<T> } = {
  get_studio_state: getStudioState,
  get_project_data: notYet('get_project_data'),
  list_project_plugins: notYet('list_project_plugins'),
  get_plugin: notYet('get_plugin'),
  list_templates: notYet('list_templates'),
  generate_code: notYet('generate_code'),
  validate_plugin: notYet('validate_plugin'),
  create_plugin: createPlugin,
  open_project_plugin: openProjectPlugin,
  edit_plugin: notYet('edit_plugin'),
  save_plugin: notYet('save_plugin')
}

async function resultOf<T extends McpToolName>(
  tool: T,
  args: McpToolArgs[T]
): Promise<McpToolResult> {
  try {
    return await MCP_EXECUTORS[tool](args)
  } catch (error) {
    log.error(`[mcp] ${tool} failed`, error)
    return failed(
      `${tool} stopped with an error: ${userMessage(error)}. Call get_studio_state and get_plugin to see what was done before you try again.`
    )
  }
}

async function answer({ callId, tool, args }: McpToolCall): Promise<void> {
  const result = await resultOf(tool, args)
  try {
    await globalThis.api.mcp.toolResult(callId, result)
  } catch (error) {
    // Unanswered, the call would hold up every later one until main gives up on it
    log.error(`[mcp] The result of ${tool} was not taken`, error)
    await globalThis.api.mcp.toolResult(
      callId,
      failed(
        `${tool} ran, but its answer is too large to send. Ask for less at a time, or call get_studio_state to see what was done.`
      )
    )
  }
}

/**
Resolves once every store that saves its state has loaded it
*/
async function savedStateLoaded(): Promise<void> {
  const stores = [
    usePluginStore,
    useProjectStore,
    useSettingsStore,
    useTemplateStore,
    useUIStore
  ].map(({ persist }) => persist)
  await Promise.all(
    stores.map(async (persist) => {
      if (persist.hasHydrated()) return
      const loaded = Promise.withResolvers<undefined>()
      persist.onFinishHydration(() => {
        loaded.resolve(undefined)
      })
      await loaded.promise
    })
  )
}

/**
Takes main's tool calls for as long as the page lives. Called once, by the page's entry: a component
would stop listening when it goes.
*/
export async function startMcpExecutor(): Promise<void> {
  await savedStateLoaded()
  const queue = { last: Promise.resolve() }
  const answerNext = async (earlier: Promise<void>, call: McpToolCall): Promise<void> => {
    await earlier
    try {
      await answer(call)
    } catch (error) {
      log.error(`[mcp] ${call.tool} was not answered`, error)
    }
  }
  globalThis.api.mcp.onToolCall((call) => {
    queue.last = answerNext(queue.last, call)
  })
  await globalThis.api.mcp.attach()
}
