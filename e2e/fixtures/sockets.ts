// The TCP sockets a running app listens on, over its whole process tree: from /proc on Linux, from
// one PowerShell query on Windows.
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import {
  liveProcesses,
  powershellItems,
  runFile,
  valueOf,
  type ProcessRecord,
  type TeardownOptions
} from './teardown'

export interface ListeningSocket {
  address: string
  port: number
  pid: number
}

export interface SocketScan {
  /**
  How many processes the tree had
  */
  processes: number
  /**
  Those of them whose open files this user may not read, so that nothing is known of their sockets
  */
  unread: ProcessRecord[]
  sockets: ListeningSocket[]
}

/**
The process `rootPid` and every process below it
*/
function treeOf(rootPid: number, live: readonly ProcessRecord[]): ProcessRecord[] {
  const tree = new Set<ProcessRecord>()
  let level = live.filter(({ pid }) => pid === rootPid)
  while (level.length > 0) {
    for (const record of level) tree.add(record)
    const parents = new Set(level.map(({ pid }) => pid))
    level = live.filter((record) => parents.has(record.ppid) && !tree.has(record))
  }
  return [...tree]
}

const LISTENING_QUERY =
  'Get-NetTCPConnection -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress'

/**
Every listening socket of the machine. The query prints nothing, which is then no list, when it
cannot run; a running Windows always has some.
*/
async function win32Listeners(options: TeardownOptions): Promise<ListeningSocket[]> {
  const items = await powershellItems(options.execFile ?? runFile, ['-Command', LISTENING_QUERY])
  return items.map((item) => {
    const address = valueOf(item, 'LocalAddress')
    const port = valueOf(item, 'LocalPort')
    const pid = valueOf(item, 'OwningProcess')
    if (typeof address !== 'string' || typeof port !== 'number' || typeof pid !== 'number') {
      throw new TypeError(`not a listening socket: ${JSON.stringify(item)}`)
    }
    return { address, port, pid }
  })
}

/**
An address as /proc/net/tcp and tcp6 write it: words of four bytes in hex, each last byte first
*/
function addressOf(hex: string): string {
  const bytes = (hex.match(/.{8}/g) ?? []).flatMap((word) => (word.match(/../g) ?? []).toReversed())
  if (bytes.length === 4) return bytes.map((byte) => Number.parseInt(byte, 16)).join('.')
  const groups = bytes.join('').match(/.{4}/g) ?? []
  // The URL parser shortens the address the way Windows prints it, in brackets
  return new URL(`http://[${groups.join(':')}]`).hostname.slice(1, -1)
}

// One listening socket (state 0A) of those tables: its address and port, what it is connected to,
// its state, five columns of counters, and its inode
const LISTENING_ROW = /^\s*\d+: (\w+):(\w+) \S+ 0A(?:\s+\S+){5}\s+(\d+) /gm

/**
The address and port of every listening socket of the machine, by the inode its owner's open
files name it with
*/
function procListeners(): Map<string, Omit<ListeningSocket, 'pid'>> {
  const listeners = new Map<string, Omit<ListeningSocket, 'pid'>>()
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    const rows = readFileSync(table, 'utf8').matchAll(LISTENING_ROW)
    for (const [, address = '', port = '', inode = ''] of rows) {
      listeners.set(inode, { address: addressOf(address), port: Number.parseInt(port, 16) })
    }
  }
  return listeners
}

/**
What an open file of a process is, or undefined once it was closed
*/
function targetOf(link: string): string | undefined {
  try {
    return readlinkSync(link)
  } catch {
    return undefined
  }
}

/**
The inodes of the sockets a process has open, or undefined when it is gone or not ours to read
*/
function socketInodes(pid: number): string[] | undefined {
  const directory = `/proc/${String(pid)}/fd`
  let fds: string[]
  try {
    fds = readdirSync(directory)
  } catch {
    return undefined
  }
  return fds.flatMap((fd) => {
    const inode = /^socket:\[(\d+)\]$/.exec(targetOf(`${directory}/${fd}`) ?? '')?.[1]
    return inode ?? []
  })
}

function procSockets(tree: readonly ProcessRecord[]): Omit<SocketScan, 'processes'> {
  const listeners = procListeners()
  const unread: ProcessRecord[] = []
  const sockets: ListeningSocket[] = []
  for (const record of tree) {
    const inodes = socketInodes(record.pid)
    if (inodes === undefined) unread.push(record)
    const held = (inodes ?? []).map((inode) => listeners.get(inode))
    for (const listener of held) {
      if (listener !== undefined) sockets.push({ ...listener, pid: record.pid })
    }
  }
  return { unread, sockets }
}

/**
The TCP sockets the process `rootPid` and all below it listen on, over IPv4 and IPv6. Throws when
there is no such process, as an empty list would then say nothing.
*/
export async function listListeningSockets(
  rootPid: number,
  options: TeardownOptions = {}
): Promise<SocketScan> {
  const { platform = process.platform, processes = async () => liveProcesses(options) } = options
  const isWindows = platform === 'win32'
  const [live, all] = await Promise.all([processes(), isWindows ? win32Listeners(options) : []])
  const tree = treeOf(rootPid, live)
  if (tree.length === 0) throw new Error(`no process ${String(rootPid)}: no socket was looked for`)
  if (!isWindows) return { processes: tree.length, ...procSockets(tree) }
  const pids = new Set(tree.map(({ pid }) => pid))
  return { processes: tree.length, unread: [], sockets: all.filter(({ pid }) => pids.has(pid)) }
}
