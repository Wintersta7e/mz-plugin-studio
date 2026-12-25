// Authoring through the MCP server of the packaged app: the twin opens the MZ project's copy, and a
// client that has nothing but the server's tools creates a plugin for each template category it is
// told of, gives it a parameter and a template of that category, and saves it into the copy. Each
// saved file is moved out of the copy and then booted here, judged as the plugins authored through
// the interface are. The files stay out of the folder of those: the run of every case counts it.
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { CATEGORIES, getTemplate } from '../../src/renderer/src/lib/generator/templates/index'
import type { McpEditOperation, McpToolRequest } from '../../src/shared/mcp-tools'
import { templateValues } from '../../tests/helpers/mz-conformance'
import { pluginsDirectory } from '../fixtures/app'
import { callTool, connectClient, enableMcp, listedTemplates, textAt } from '../fixtures/mcp'
import { authoredCase } from './cases'
import { failedCases, type CaseRun } from './every-case'
import { expect, openCopy, test } from './fixtures'

// Without a parameter the check of what a plugin reads would have nothing to judge
const PARAMETER = {
  op: 'addParameter',
  parameter: {
    id: 'authoredCount',
    name: 'authoredCount',
    text: 'Count',
    desc: '',
    type: 'number',
    default: 3
  }
} as const satisfies McpEditOperation

/**
The first template of each category, by category, as list_templates gives them
*/
async function templateOfEach(
  call: (request: McpToolRequest) => Promise<unknown>
): Promise<Map<string, string>> {
  const firsts = new Map<string, string>()
  const templates = await listedTemplates(call)
  for (const listed of templates) {
    const category = textAt(listed, 'category')
    if (!firsts.has(category)) firsts.set(category, textAt(listed, 'id'))
  }
  return firsts
}

/**
The values a client gives the template: all but the plugin's name, which the app knows
*/
const givenValues = (templateId: string): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(templateValues(templateId)).filter(([field]) => field !== 'pluginName')
  )

/**
The first line the template inserts under those values, in a plugin of this name
*/
function insertedLine(templateId: string, pluginName: string): string {
  const values = { ...templateValues(templateId), pluginName }
  const [line = ''] = getTemplate(templateId)?.generate(values).split('\n', 1) ?? []
  return line.trim()
}

test.describe('authoring through the MCP server', () => {
  test('saves one plugin per template category, and each one runs in the copy', async ({
    mz,
    twin
  }, testInfo) => {
    test.setTimeout(300_000)
    await openCopy(twin, mz.copy)
    const client = await connectClient(await enableMcp(twin))
    const call = async (request: McpToolRequest): Promise<unknown> => {
      const { isError, value } = await callTool(client, request)
      expect(isError ? value : 'no refusal', request.tool).toBe('no refusal')
      return value
    }

    const kept: string[] = []
    mkdirSync(testInfo.outputPath('saved'), { recursive: true })
    const templates = await templateOfEach(call)
    for (const [category, templateId] of templates) {
      const name = `Client_${category.replaceAll('-', '_')}`
      const created = await call({ tool: 'create_plugin', args: { meta: { name } } })
      const tabId = textAt(created, 'tabId')
      const insert = { op: 'insertTemplate', templateId, values: givenValues(templateId) } as const
      await call({ tool: 'edit_plugin', args: { tabId, operations: [PARAMETER, insert] } })
      // A plugin the app itself has doubts about is answered with more than these
      const saved = await call({ tool: 'save_plugin', args: { tabId } })
      expect(saved, templateId).toEqual({
        kind: 'saved',
        file: expect.stringContaining(`${name}.js`),
        dirtyAfter: false
      })

      const file = path.join(pluginsDirectory(mz.copy), `${name}.js`)
      const line = insertedLine(templateId, name)
      expect(line, templateId).not.toBe('')
      expect(readFileSync(file, 'utf8'), templateId).toContain(line)
      const keptFile = testInfo.outputPath('saved', `${name}.js`)
      copyFileSync(file, keptFile)
      rmSync(file)
      kept.push(keptFile)
    }
    await client.close()

    const runs: CaseRun[] = []
    for (const file of kept) {
      const kase = authoredCase(file)
      // One boot at a time: each one resets and installs into the same copy
      runs.push({ kase, verdict: await mz.run(kase, testInfo.outputPath('booted', kase.file)) })
    }
    const total = (key: 'commands' | 'values'): number =>
      runs.reduce((sum, { verdict }) => sum + verdict[key], 0)
    const failed = failedCases(runs)
    mz.print(
      `mcp authoring: level ${mz.level} categories ${String(runs.length)}/${String(CATEGORIES.length)}` +
        ` failed ${String(failed.length)}` +
        ` commands ${String(total('commands'))} values ${String(total('values'))}`
    )

    expect(failed).toStrictEqual([])
    expect(runs, 'categories').toHaveLength(CATEGORIES.length)
    expect(
      runs.filter(({ verdict }) => verdict.values === 0).map(({ kase }) => kase.id),
      'plugins whose parameter was not read'
    ).toStrictEqual([])
    expect(total('commands'), 'commands run').toBeGreaterThan(0)
  })
})
