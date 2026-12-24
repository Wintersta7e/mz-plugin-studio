// The page's entry: it shows the app, and starts taking the MCP server's calls, once.
import { act, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createFakeApi } from '../helpers/fake-api'

vi.mock(import('../../src/renderer/src/App'), () => ({ default: () => <p>The app</p> }))

describe('entry of the page', () => {
  it('shows the app and tells main once that the page takes tool calls', async () => {
    expect.assertions(3)

    type McpApi = Window['api']['mcp']
    const attach = vi.fn<McpApi['attach']>().mockResolvedValue()
    const onToolCall = vi.fn<McpApi['onToolCall']>().mockReturnValue(vi.fn<() => void>())
    vi.stubGlobal('api', createFakeApi({ mcp: { attach, onToolCall } }))
    // The test page has no Trusted Types of its own
    vi.stubGlobal('trustedTypes', { createPolicy: vi.fn<() => void>() })
    const root = document.createElement('div')
    root.id = 'root'
    document.body.append(root)
    await act(async () => import('../../src/renderer/src/main'))

    expect(screen.getByText('The app')).toBeInTheDocument()

    await expect.poll(() => attach.mock.calls.length).toBe(1)

    expect(onToolCall).toHaveBeenCalledTimes(1)
  })
})
