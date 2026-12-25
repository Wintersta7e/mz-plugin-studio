// One valid set of arguments for each MCP tool, so that a new tool does not compile without one.
import type { McpToolName, McpToolRequest } from '../../src/shared/mcp-tools'

type SampleArguments = {
  [T in McpToolName]: Extract<McpToolRequest, { tool: T }>['args']
}

export const SAMPLE_ARGUMENTS: SampleArguments = {
  get_studio_state: {},
  get_project_data: { kind: 'switches', search: 'door', offset: 0 },
  list_project_plugins: { offset: 0 },
  get_plugin: {
    tabId: 'tab-1',
    page: { list: 'parameters', offset: 0 },
    text: { field: 'help', language: 'ja', fromLine: 1, lineCount: 2000 }
  },
  list_templates: { templateId: 'audio-se-player', offset: 0 },
  generate_code: { tabId: 'tab-1', window: { fromLine: 1, lineCount: 20 } },
  validate_plugin: { tabId: 'tab-1' },
  create_plugin: { meta: { name: 'Sample_Plugin', localizations: { ja: { help: 'x' } } } },
  open_project_plugin: { filename: 'Sample_Plugin.js' },
  edit_plugin: {
    tabId: 'tab-1',
    operations: [
      { op: 'updateMeta', changes: { author: 'Sample' } },
      {
        op: 'addParameter',
        parameter: { name: 'speed', text: 'Speed', desc: '', type: 'number', default: 1 }
      }
    ]
  },
  save_plugin: { tabId: 'tab-1' }
}
