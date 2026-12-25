// The MCP server in Settings: what it says of the server, its switch and buttons from the keyboard,
// and the status bar's note that the server is on, or that it does not run although it should. The
// texts come from the app's own list.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StatusBar } from '../../src/renderer/src/components/layout/StatusBar'
import { SettingsDialog } from '../../src/renderer/src/components/settings/SettingsDialog'
import { MCP_COPY, mcpStatusText } from '../../src/renderer/src/lib/mcp-copy'
import { useMcpStatusStore, useToastStore } from '../../src/renderer/src/stores'
import type { McpConfigureAnswer, McpStatus } from '../../src/shared/ipc-types'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

const OFF: McpStatus = { state: 'off' }
const LISTENING: McpStatus = { state: 'listening', url: 'http://127.0.0.1:50000/mcp' }
const PORT_IN_USE: McpStatus = { state: 'port-in-use' }

const api = {
  status: vi.fn<Window['api']['mcp']['status']>(),
  configure: vi.fn<Window['api']['mcp']['configure']>(),
  copyConnection: vi.fn<Window['api']['mcp']['copyConnection']>()
}

function prepare(): void {
  resetStores()
  for (const spy of Object.values(api)) spy.mockReset()
  api.copyConnection.mockResolvedValue()
  vi.stubGlobal('api', createFakeApi({ mcp: api }))
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
}

/**
Lets main's answers arrive
*/
async function flush(): Promise<void> {
  await Promise.resolve()
}

const region = (): HTMLElement => within(screen.getByRole('tabpanel')).getByRole('status')

/**
Settings, open on the server's tab, once it shows the state main answered
*/
async function open(status: McpStatus): Promise<ReturnType<typeof userEvent.setup>> {
  api.status.mockResolvedValue(status)
  render(<SettingsDialog open initialTab="mcp" onOpenChange={vi.fn<(isOpen: boolean) => void>()} />)
  await act(flush)

  expect(region()).toHaveTextContent(mcpStatusText(status).replaceAll('\n', ' '))
  return userEvent.setup()
}

const theSwitch = (): HTMLElement => screen.getByRole('switch', { name: MCP_COPY.switchLabel })
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const buttonNames = (): string[] =>
  within(screen.getByRole('tabpanel'))
    .queryAllByRole('button')
    .map((element) => element.textContent)
const toasts = (): string[] => useToastStore.getState().toasts.map(({ message }) => message)

describe('settings of the MCP server', () => {
  beforeEach(prepare)

  afterEach(unstubGlobals)

  it.each<[string, McpStatus, boolean, string[]]>([
    ['off', OFF, false, []],
    ['on', LISTENING, true, [MCP_COPY.copyConnection, MCP_COPY.newKey]],
    ['without its port', PORT_IN_USE, true, [MCP_COPY.newPort]],
    ['failed', { state: 'error', error: 'disk full' }, true, []],
    [
      'on, a change refused',
      { ...LISTENING, error: 'disk full' },
      true,
      [MCP_COPY.copyConnection, MCP_COPY.newKey]
    ]
  ])('shows a server that is %s', async (_name, status, isOn, buttons) => {
    expect.hasAssertions()

    await open(status)

    expect(theSwitch()).toHaveAttribute('aria-checked', String(isOn))
    expect(buttonNames()).toStrictEqual(buttons)
    expect(region()).toHaveTextContent(status.url ?? /\S/)
    expect(region()).toHaveTextContent(status.error ?? /\S/)
  })

  it('does not say of a server that went off that nothing changed', async () => {
    expect.assertions(2)

    const error = 'It is off now, but that could not be saved: disk full'
    await open({ ...OFF, error })

    expect(region()).toHaveTextContent(`Off. ${error}`)
  })

  it('goes on and off from the keyboard, and says so in a region that was there before', async () => {
    expect.hasAssertions()

    const user = await open(OFF)
    const before = region()
    act(() => {
      theSwitch().focus()
    })

    api.configure.mockResolvedValueOnce(LISTENING)
    await user.keyboard(' ')

    expect(before).toHaveTextContent(mcpStatusText(LISTENING))

    api.configure.mockResolvedValueOnce(OFF)
    await user.keyboard('{Enter}')

    expect(before).toHaveTextContent(mcpStatusText(OFF))
    expect(before).toHaveAttribute('aria-live', 'polite')
    expect(theSwitch()).toHaveFocus()
    expect(api.configure.mock.calls).toStrictEqual([[{ enabled: true }], [{ enabled: false }]])
  })

  it('stays off when the user says no in the question main asks', async () => {
    expect.hasAssertions()

    const user = await open(OFF)
    api.configure.mockResolvedValueOnce(OFF)
    await user.click(theSwitch())

    expect(theSwitch()).toHaveAttribute('aria-checked', 'false')
  })

  it('asks main once while it waits for the answer', async () => {
    expect.hasAssertions()

    const user = await open(OFF)
    const answer = Promise.withResolvers<McpStatus>()
    api.configure.mockReturnValueOnce(answer.promise)
    await user.click(theSwitch())
    await user.click(theSwitch())

    expect(api.configure).toHaveBeenCalledTimes(1)

    await act(async () => {
      answer.resolve(LISTENING)
      await answer.promise
    })
    api.configure.mockResolvedValueOnce(OFF)
    await user.click(theSwitch())

    expect(api.configure).toHaveBeenCalledTimes(2)
  })
})

describe('settings of the MCP server: its buttons', () => {
  beforeEach(prepare)

  afterEach(unstubGlobals)

  it('has Tab go from the switch through the buttons, each run by a key', async () => {
    expect.hasAssertions()

    const user = await open(LISTENING)
    act(() => {
      theSwitch().focus()
    })
    await user.tab()
    expect(button(MCP_COPY.copyConnection)).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(api.copyConnection).toHaveBeenCalledTimes(1)

    await user.tab()
    expect(button(MCP_COPY.newKey)).toHaveFocus()
    api.configure.mockResolvedValueOnce(LISTENING)
    await user.keyboard(' ')
    expect(api.configure.mock.calls).toStrictEqual([[{ newKey: true }]])

    expect(toasts()).toStrictEqual([MCP_COPY.copied, MCP_COPY.keyMade])
  })

  it('does not claim a new key that main did not make', async () => {
    expect.hasAssertions()

    const user = await open(LISTENING)
    api.configure.mockResolvedValueOnce({ ...LISTENING, error: 'disk full' })
    await user.click(button(MCP_COPY.newKey))

    expect(toasts()).toStrictEqual([])
    expect(region()).toHaveTextContent('disk full')
  })

  it('claims no new key when the user says no in the question main asks', async () => {
    expect.hasAssertions()

    const user = await open(LISTENING)
    api.configure.mockResolvedValueOnce({ ...LISTENING, isCancelled: true })
    await user.click(button(MCP_COPY.newKey))

    expect(api.configure.mock.calls).toStrictEqual([[{ newKey: true }]])
    expect(toasts()).toStrictEqual([])
    expect(region()).toHaveTextContent(mcpStatusText(LISTENING))
  })

  it('takes a new port', async () => {
    expect.hasAssertions()

    const user = await open(PORT_IN_USE)
    api.configure.mockResolvedValueOnce(LISTENING)
    await user.click(button(MCP_COPY.newPort))

    expect(api.configure.mock.calls).toStrictEqual([[{ newPort: true }]])
    expect(buttonNames()).toStrictEqual([MCP_COPY.copyConnection, MCP_COPY.newKey])
  })

  it('says before and after a new port that the key is new too', async () => {
    expect.hasAssertions()

    const user = await open(PORT_IN_USE)

    expect(region()).toHaveTextContent(/new port and a new access key/)

    api.configure.mockResolvedValueOnce(LISTENING)
    await user.click(button(MCP_COPY.newPort))

    expect(toasts()).toStrictEqual([expect.stringMatching(/new port and a new access key/)])
  })

  it.each<McpConfigureAnswer>([
    { ...PORT_IN_USE, error: 'disk full' },
    { state: 'error', error: 'no port' },
    { ...LISTENING, isCancelled: true }
  ])('does not claim a new port when main answers %j', async (status) => {
    expect.hasAssertions()

    const user = await open(PORT_IN_USE)
    api.configure.mockResolvedValueOnce(status)
    await user.click(button(MCP_COPY.newPort))

    expect(toasts()).toStrictEqual([])
    expect(region()).toHaveTextContent(status.error ?? mcpStatusText(LISTENING))
  })

  it('says so when main refuses a request', async () => {
    expect.hasAssertions()

    const user = await open(LISTENING)
    api.copyConnection.mockRejectedValueOnce(new Error('clipboard busy'))
    await user.click(button(MCP_COPY.copyConnection))
    api.configure.mockRejectedValueOnce(new Error('no answer'))
    await user.click(theSwitch())

    expect(toasts()).toStrictEqual([
      `${MCP_COPY.failed} clipboard busy`,
      `${MCP_COPY.failed} no answer`
    ])
  })
})

describe('status bar: MCP server', () => {
  beforeEach(prepare)

  afterEach(unstubGlobals)

  it('has no button while the server is off, or not known to be on', () => {
    expect.hasAssertions()

    render(<StatusBar onOpenMcpSettings={vi.fn<() => void>()} />)
    const before = screen.queryAllByRole('button')
    act(() => {
      useMcpStatusStore.setState({ status: OFF })
    })

    expect([...before, ...screen.queryAllByRole('button')]).toStrictEqual([])
  })

  it.each<[string, McpStatus, string, string]>([
    ['listens', LISTENING, MCP_COPY.statusBar, 'text-primary-text'],
    ['has no port', PORT_IN_USE, MCP_COPY.statusBarFailed, 'light:text-warning-text'],
    [
      'could not start',
      { state: 'error', error: 'disk full' },
      MCP_COPY.statusBarFailed,
      'light:text-warning-text'
    ]
  ])(
    'has a button in its own colour for a server that %s, which opens its settings',
    async (_name, status, text, colour) => {
      expect.hasAssertions()

      const onOpenMcpSettings = vi.fn<() => void>()
      useMcpStatusStore.setState({ status })
      render(<StatusBar onOpenMcpSettings={onOpenMcpSettings} />)
      await userEvent.click(screen.getByRole('button'))

      expect(screen.getByRole('button')).toHaveAccessibleName(text)
      expect(screen.getByRole('button')).toHaveClass(colour)
      expect(onOpenMcpSettings).toHaveBeenCalledTimes(1)
    }
  )
})
