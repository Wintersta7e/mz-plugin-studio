import { useEffect, useRef } from 'react'
import { Copy, KeyRound, Shuffle } from 'lucide-react'
import { Button } from '../ui/button'
import { Label } from '../ui/label'
import { Switch } from '../ui/switch'
import { useMcpStatusStore, useToastStore } from '../../stores'
import { MCP_COPY, mcpStatusText } from '../../lib/mcp-copy'
import { userMessage } from '../../lib/utilities'
import type { McpConfigureChange } from '../../../../shared/ipc-types'

/**
Runs one request to main at a time: main may be asking the user, and a second click would only
queue the same question again. A request main refuses is reported.
*/
function useRequest(): (request: () => Promise<void>) => void {
  const isWaitingRef = useRef(false)
  const addToast = useToastStore((s) => s.addToast)
  const run = async (request: () => Promise<void>): Promise<void> => {
    if (isWaitingRef.current) return
    isWaitingRef.current = true
    try {
      await request()
    } catch (error) {
      addToast({ type: 'error', message: `${MCP_COPY.failed} ${userMessage(error)}` })
    } finally {
      isWaitingRef.current = false
    }
  }
  return (request) => {
    void run(request)
  }
}

export function McpSection() {
  const status = useMcpStatusStore((s) => s.status)
  const refresh = useMcpStatusStore((s) => s.refresh)
  const configure = useMcpStatusStore((s) => s.configure)
  const addToast = useToastStore((s) => s.addToast)
  const request = useRequest()
  const state = status?.state ?? 'off'

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleSwitch = (isOn: boolean): void => {
    request(async () => {
      await configure({ enabled: isOn })
    })
  }
  const handleCopy = (): void => {
    request(async () => {
      await globalThis.api.mcp.copyConnection()
      addToast({ type: 'success', message: MCP_COPY.copied })
    })
  }
  const renewing = (change: McpConfigureChange, made: string) => (): void => {
    request(async () => {
      const { state: next, error, isCancelled } = await configure(change)
      const isMade = next === 'listening' && error === undefined && isCancelled === undefined
      if (isMade) addToast({ type: 'success', message: made })
    })
  }
  const handleNewKey = renewing({ newKey: true }, MCP_COPY.keyMade)
  const handleNewPort = renewing({ newPort: true }, MCP_COPY.portMade)

  return (
    <div className="space-y-4">
      <div className="space-y-2 text-xs text-muted-foreground">
        <p>{MCP_COPY.about}</p>
        <p>{MCP_COPY.access}</p>
        <p>{MCP_COPY.provider}</p>
      </div>
      <div className="flex items-center justify-between">
        <Label htmlFor="mcpServer">{MCP_COPY.switchLabel}</Label>
        <Switch
          id="mcpServer"
          data-testid="mcp-switch"
          checked={state !== 'off'}
          onCheckedChange={handleSwitch}
        />
      </div>
      {/* Always rendered, so a screen reader announces each change */}
      <p role="status" aria-live="polite" className="whitespace-pre-line break-words text-sm">
        {status !== undefined && mcpStatusText(status)}
      </p>
      {state === 'listening' && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              data-testid="mcp-copy-connection"
              onClick={handleCopy}
            >
              <Copy className="mr-1 h-3 w-3" />
              {MCP_COPY.copyConnection}
            </Button>
            <Button variant="outline" size="sm" onClick={handleNewKey}>
              <KeyRound className="mr-1 h-3 w-3" />
              {MCP_COPY.newKey}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{MCP_COPY.buttonsHelp}</p>
        </div>
      )}
      {state === 'port-in-use' && (
        <Button variant="outline" size="sm" onClick={handleNewPort}>
          <Shuffle className="mr-1 h-3 w-3" />
          {MCP_COPY.newPort}
        </Button>
      )}
    </div>
  )
}
