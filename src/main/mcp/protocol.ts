// The JSON-RPC layer of the MCP endpoint: one message in, the HTTP status and the message out. It
// holds nothing between two messages.
import { isUtf8 } from 'node:buffer'
import {
  MCP_INSTRUCTIONS,
  MCP_PROTOCOL_VERSIONS,
  MCP_TOOLS,
  MCP_TOOL_DESCRIPTORS,
  type McpProtocolVersion,
  type McpToolName,
  type McpToolRequest,
  type McpToolResult,
  type TransportRefusalKind
} from '../../shared/mcp-tools'
import { assertSubset, checkSchema } from './schema-check'
import { isRecord } from '../../shared/unknown-value'

// A schema that asks for more than the check reads would let anything through in silence
for (const tool of MCP_TOOLS) assertSubset(MCP_TOOL_DESCRIPTORS[tool].inputSchema)

/**
What a client calls a request by. Two clients may use the same ones.
*/
export type RequestId = string | number

/**
A call as the client sent it: a known tool, and arguments nobody has checked yet
*/
interface UncheckedRequest {
  tool: McpToolName
  args: Record<string, unknown>
}

/**
The outcome of a call: the tool's value, or why there is none
*/
export type McpCallAnswer =
  McpToolResult | { ok: false; kind: TransportRefusalKind; message: string }

/**
Where the endpoint writes its log lines: never the key, a header, a body or an argument
*/
export interface McpLog {
  info(line: string): void
  warn(line: string): void
}

export interface ProtocolDependencies {
  appVersion: string
  /**
  Runs a call; `id` is the one its client gave it
  */
  onCall(request: McpToolRequest, id: RequestId): Promise<McpCallAnswer>
  /**
  A client no longer wants the call it gave this id
  */
  onCancel(id: RequestId): void
  log: McpLog
}

/**
A message's answer: its HTTP status, the JSON-RPC message to send if any, and, for a refused
message, the reason to log
*/
interface MessageAnswer {
  status: 200 | 202 | 400
  body?: object
  refusal?: string
}

const PARSE_ERROR = -32_700
const INVALID_REQUEST = -32_600
const METHOD_NOT_FOUND = -32_601
const INVALID_PARAMS = -32_602
/**
The code of a request refused before its message was read
*/
const REFUSED = -32_000

const NOT_JSON = 'The body is not JSON in UTF-8'

const [DEFAULT_VERSION] = MCP_PROTOCOL_VERSIONS

const isRequestId = (value: unknown): value is RequestId =>
  typeof value === 'string' || typeof value === 'number'

const isSupported = (version: unknown): version is McpProtocolVersion =>
  MCP_PROTOCOL_VERSIONS.some((supported) => supported === version)

const toolNamed = (name: unknown): McpToolName | undefined =>
  MCP_TOOLS.find((tool) => tool === name)

/**
A JSON-RPC error; one that answers no readable request leaves `id` out
*/
const errorBody = (code: number, message: string, id?: RequestId): object => ({
  jsonrpc: '2.0',
  ...(id !== undefined && { id }),
  error: { code, message }
})

/**
The body of a request the server refuses before it reads a message
*/
export const refusalBody = (message: string): object => errorBody(REFUSED, message)

const refused = (code: number, reason: string, id?: RequestId): MessageAnswer => ({
  status: 400,
  body: errorBody(code, reason, id),
  refusal: reason
})

/**
The answer to a tool call: its value, or its refusal, once as text and once as an object
*/
function callResult(answer: McpCallAnswer): object {
  const value = answer.ok ? answer.value : { kind: answer.kind, message: answer.message }
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
    ...(!answer.ok && { isError: true })
  }
}

/**
What a client is told of a call whose arguments are wrong
*/
const badArguments = (tool: McpToolName, problem: string): string =>
  `${problem}. Nothing was done. Correct the arguments and call ${tool} again.`

/**
Whether a call's arguments are what its tool's published schema allows; `refuse` gets why not
*/
function isAllowed(
  request: UncheckedRequest,
  refuse: (reason: string) => void
): request is McpToolRequest {
  const problem = checkSchema(MCP_TOOL_DESCRIPTORS[request.tool].inputSchema, request.args)
  if (problem !== undefined) refuse(badArguments(request.tool, problem))
  return problem === undefined
}

async function answerCall(
  id: RequestId,
  request: UncheckedRequest,
  dependencies: ProtocolDependencies
): Promise<McpCallAnswer> {
  let message = ''
  const isRun = isAllowed(request, (reason) => {
    message = reason
  })
  return isRun
    ? dependencies.onCall(request, id)
    : { ok: false, kind: 'invalid-arguments', message }
}

async function answerRequest(
  id: RequestId,
  method: string,
  params: Record<string, unknown>,
  dependencies: ProtocolDependencies
): Promise<MessageAnswer> {
  const result = (value: object): MessageAnswer => ({
    status: 200,
    body: { jsonrpc: '2.0', id, result: value }
  })
  const failure = (code: number, reason: string): MessageAnswer => ({
    status: 200,
    body: errorBody(code, reason, id)
  })
  // What the client asked for is its own text, so the log gets the reason alone
  const unknown = (code: number, reason: string): MessageAnswer => ({
    ...failure(code, reason),
    refusal: reason
  })
  switch (method) {
    case 'initialize': {
      const { protocolVersion: asked } = params
      const protocolVersion = isSupported(asked) ? asked : DEFAULT_VERSION
      dependencies.log.info(`[mcp] Connected, protocol ${protocolVersion}`)
      return result({
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'mz-plugin-studio', version: dependencies.appVersion },
        instructions: MCP_INSTRUCTIONS
      })
    }
    case 'ping': {
      return result({})
    }
    case 'tools/list': {
      return result({ tools: MCP_TOOLS.map((name) => ({ name, ...MCP_TOOL_DESCRIPTORS[name] })) })
    }
    case 'tools/call': {
      const tool = toolNamed(params['name'])
      if (tool === undefined) return unknown(INVALID_PARAMS, 'Unknown tool')
      const args = params['arguments'] ?? {}
      if (!isRecord(args)) {
        dependencies.log.info(`[mcp] ${tool}: invalid-arguments`)
        return failure(INVALID_PARAMS, badArguments(tool, 'arguments must be an object'))
      }
      const answer = await answerCall(id, { tool, args }, dependencies)
      dependencies.log.info(`[mcp] ${tool}: ${answer.ok ? 'ok' : answer.kind}`)
      return result(callResult(answer))
    }
    default: {
      return unknown(METHOD_NOT_FOUND, 'Method not found')
    }
  }
}

/**
A message the endpoint reads: a request has an id and a method, a notification no id, and a
response, which it never waits for, no method
*/
interface Message {
  id?: RequestId
  method?: string
  params: Record<string, unknown>
}

function checkMessage(value: unknown): Message | undefined {
  if (!isRecord(value) || value['jsonrpc'] !== '2.0') return undefined
  const { id, method, params = {} } = value
  if (!isRecord(params) || (id !== undefined && !isRequestId(id))) return undefined
  const named = { params, ...(id !== undefined && { id }) }
  if (typeof method === 'string') return { ...named, method }
  const isResponse = method === undefined && ('result' in value || 'error' in value)
  return isResponse ? named : undefined
}

/**
Answers the body of one POST; `version` is its `MCP-Protocol-Version` header
*/
export async function answerMessage(
  body: Buffer,
  version: string | undefined,
  dependencies: ProtocolDependencies
): Promise<MessageAnswer> {
  let value: unknown
  try {
    // Decoding would put a replacement character into someone's code for each byte it cannot read
    if (!isUtf8(body)) return refused(PARSE_ERROR, NOT_JSON)
    value = JSON.parse(body.toString('utf8'))
  } catch {
    return refused(PARSE_ERROR, NOT_JSON)
  }
  const message = checkMessage(value)
  if (message === undefined) {
    return refused(INVALID_REQUEST, 'The body is not one JSON-RPC 2.0 message')
  }
  const { id, method, params } = message
  if (method !== 'initialize' && !isSupported(version)) {
    const supported = MCP_PROTOCOL_VERSIONS.join(', ')
    return refused(INVALID_REQUEST, `MCP-Protocol-Version must be one of ${supported}`, id)
  }
  if (id !== undefined && method !== undefined) {
    return answerRequest(id, method, params, dependencies)
  }
  const { requestId } = params
  if (method === 'notifications/cancelled' && isRequestId(requestId)) {
    dependencies.onCancel(requestId)
  }
  // A notification or a response is taken, and gets no answer
  return { status: 202 }
}
