// Ends a launched app and deletes its folders. Imports no test library, so the unit suite calls
// the same functions the fixtures do; each takes the platform, the process list, the program
// runner and the retry bound as an optional last argument, defaulting to this machine's.
import { execFile, type ChildProcess } from 'node:child_process'
import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync
} from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

// How long teardown lets the app close itself before it kills the process tree, and how long
// the killed tree may take to go
export const TEARDOWN_BOUND_MS = 10_000

// How long a folder Windows refused to delete is retried: above the longest hold measured on a
// Windows runner, 25 s
export const RETRY_BOUND_MS = 30_000
const RETRY_STEP_MS = 100

export interface ProcessRecord {
  pid: number
  ppid: number
  name: string
  executablePath: string | undefined
  commandLine: string | undefined
}

/**
Runs `file` with `args`, `environment` added to this process's own, and hands its standard
output to `done`, with no error when it exited 0
*/
export type RunFile = (
  file: string,
  args: readonly string[],
  done: (error: Error | undefined, stdout: string) => void,
  environment?: Readonly<Record<string, string>>
) => void

// A process the system's restart manager names as holding a file, and its kind of application
export interface LockHolder {
  pid: number
  name: string
  type: string
}

export interface TeardownOptions {
  platform?: NodeJS.Platform
  execFile?: RunFile
  processes?: () => Promise<ProcessRecord[]>
  // A process started from below one of these folders is named as a holder
  appDirectories?: readonly string[]
  retryBoundMs?: number
  // Where the diagnostic lines go, one call per line
  print?: (line: string) => void
  // The rename the lock probe tries, and undoes, on every entry
  rename?: (from: string, to: string) => void
}

const printLine = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

export const runFile: RunFile = (file, args, done, environment = {}) => {
  execFile(
    file,
    args,
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...environment } },
    (error, stdout) => {
      done(error ?? undefined, stdout)
    }
  )
}

export const valueOf = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined

// The code of a failed system call, undefined for any other error
const codeOf = (error: unknown): unknown => valueOf(error, 'code')

/**
True when `target` is `root` or lies below it
*/
export function isWithin(target: string, root: string): boolean {
  const fromRoot = path.relative(root, target)
  return !fromRoot.startsWith('..') && !path.isAbsolute(fromRoot)
}

/**
True until the child exited or a signal ended it
*/
export function isRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null
}

/**
Whether any process of the tree is left; on Linux the tree is the launch's process group
*/
function isTreeAlive(pid: number, platform: NodeJS.Platform): boolean {
  try {
    process.kill(platform === 'win32' ? pid : -pid, 0)
    return true
  } catch (error) {
    return codeOf(error) === 'EPERM'
  }
}

/**
Kills a launched app's whole process tree and waits until it is gone. On Windows `taskkill`
runs only while the child runs: once it exited, its PID may already name another process.
*/
export async function killTree(child: ChildProcess, options: TeardownOptions = {}): Promise<void> {
  const { platform = process.platform, execFile: run = runFile } = options
  const { pid } = child
  if (pid === undefined) return
  if (platform === 'win32') {
    if (isRunning(child)) {
      // taskkill exits non-zero once the tree is already gone
      await new Promise<void>((resolve) => {
        run('taskkill', ['/T', '/F', '/PID', String(pid)], () => {
          resolve()
        })
      })
    }
  } else if (isTreeAlive(pid, platform)) {
    // The app is started detached, so its pid leads its own process group
    try {
      process.kill(-pid, 'SIGKILL')
    } catch (error) {
      if (codeOf(error) !== 'ESRCH') throw error
    }
  }
  const deadline = Date.now() + TEARDOWN_BOUND_MS
  while (isTreeAlive(pid, platform)) {
    if (Date.now() > deadline)
      throw new Error(`process tree ${String(pid)} still running after kill`)
    await sleep(50)
  }
}

/**
Whether renaming `entry` and back fails, undoing the first rename when only the second failed
*/
function isRenameRefused(entry: string, rename: (from: string, to: string) => void): boolean {
  const probe = `${entry}.lock-probe`
  try {
    rename(entry, probe)
  } catch {
    return true
  }
  try {
    rename(probe, entry)
    return false
  } catch {
    return true
  }
}

/**
Whether another process holds `file` open: opening it for writing or renaming it fails
*/
function isLocked(file: string, rename: (from: string, to: string) => void): boolean {
  try {
    closeSync(openSync(file, 'r+'))
  } catch {
    return true
  }
  return isRenameRefused(file, rename)
}

/**
The entries below `directory` another process holds: files it cannot open for writing or
rename, and folders it cannot rename (a process whose working folder lies inside holds them),
the folders ending in the path separator
*/
export function lockedEntries(directory: string, options: TeardownOptions = {}): string[] {
  const { rename = renameSync } = options
  const held: string[] = []
  const entries = readdirSync(directory, { encoding: 'utf8', recursive: true })
  for (const entry of entries) {
    const full = path.join(directory, entry)
    // An entry the removal deleted meanwhile is no longer held
    const stats = statSync(full, { throwIfNoEntry: false })
    if (stats?.isDirectory() === true) {
      if (isRenameRefused(full, rename)) held.push(`${entry}${path.sep}`)
    } else if (stats?.isFile() === true && isLocked(full, rename)) {
      held.push(entry)
    }
  }
  return held
}

/**
The text value at `key`, or undefined where the query gave none
*/
function textOf(value: unknown, key: string): string | undefined {
  const text = valueOf(value, key)
  return typeof text === 'string' ? text : undefined
}

const WIN32_QUERY =
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress'

/**
Runs PowerShell with `args` and reads the JSON it printed as a list: one item comes back as an
object, more as a list
*/
export async function powershellItems(
  run: RunFile,
  args: readonly string[],
  environment?: Readonly<Record<string, string>>
): Promise<unknown[]> {
  const stdout = await new Promise<string>((resolve, reject) => {
    run(
      'powershell',
      ['-NoProfile', ...args],
      (error, text) => {
        if (error === undefined) resolve(text)
        else reject(error)
      },
      environment
    )
  })
  const parsed: unknown = JSON.parse(stdout)
  const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
  return items
}

async function win32Processes(run: RunFile): Promise<ProcessRecord[]> {
  const items = await powershellItems(run, ['-Command', WIN32_QUERY])
  const records: ProcessRecord[] = []
  for (const item of items) {
    const pid = valueOf(item, 'ProcessId')
    const ppid = valueOf(item, 'ParentProcessId')
    if (typeof pid === 'number' && typeof ppid === 'number') {
      records.push({
        pid,
        ppid,
        name: textOf(item, 'Name') ?? '',
        executablePath: textOf(item, 'ExecutablePath'),
        commandLine: textOf(item, 'CommandLine')
      })
    }
  }
  return records
}

/**
The contents of `file`, or undefined once the process exited or when it is not ours to read
*/
function readOrUndefined(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

function executableOf(pid: string): string | undefined {
  try {
    return readlinkSync(`/proc/${pid}/exe`)
  } catch {
    return undefined
  }
}

function procProcesses(): ProcessRecord[] {
  const records: ProcessRecord[] = []
  for (const entry of readdirSync('/proc')) {
    const stat = /^\d+$/.test(entry) ? readOrUndefined(`/proc/${entry}/stat`) : undefined
    if (stat === undefined) continue
    // The name sits in parentheses and may hold any character; the state and then the parent's
    // pid follow the closing one
    const close = stat.lastIndexOf(')')
    const [, ppid] = stat.slice(close + 2).split(' ', 2)
    const commandLine = readOrUndefined(`/proc/${entry}/cmdline`)?.replaceAll('\0', ' ').trim()
    records.push({
      pid: Number(entry),
      ppid: Number(ppid),
      name: stat.slice(stat.indexOf('(') + 1, close),
      executablePath: executableOf(entry),
      commandLine: commandLine === '' ? undefined : commandLine
    })
  }
  return records
}

/**
Every running process this machine lets us read: one Windows process query, or /proc elsewhere
*/
export async function liveProcesses(options: TeardownOptions = {}): Promise<ProcessRecord[]> {
  const { platform = process.platform, execFile: run = runFile } = options
  return platform === 'win32' ? win32Processes(run) : procProcesses()
}

// The environment variable that carries the file list, as JSON, to the restart manager query
const LOCKED_FILES_VARIABLE = 'MZ_LOCKED_FILES'

// Asks the system's restart manager which processes hold the files listed in the variable, and
// prints each as { pid, name, type }, type being the restart manager's application type name
const RESTART_MANAGER_QUERY = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "Add-Type -TypeDefinition @'",
  'using System;',
  'using System.ComponentModel;',
  'using System.Runtime.InteropServices;',
  'public static class LockQuery {',
  '  [StructLayout(LayoutKind.Sequential)]',
  '  public struct UniqueProcess { public int ProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME StartTime; }',
  '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
  '  public struct ProcessInfo {',
  '    public UniqueProcess Process;',
  '    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string AppName;',
  '    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string ServiceShortName;',
  '    public int ApplicationType;',
  '    public uint AppStatus;',
  '    public uint SessionId;',
  '    [MarshalAs(UnmanagedType.Bool)] public bool Restartable;',
  '  }',
  '  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]',
  '  static extern int RmStartSession(out uint session, int flags, string key);',
  '  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]',
  '  static extern int RmRegisterResources(uint session, uint fileCount, string[] files, uint appCount, UniqueProcess[] apps, uint serviceCount, string[] services);',
  '  [DllImport("rstrtmgr.dll")]',
  '  static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] ProcessInfo[] apps, ref uint reasons);',
  '  [DllImport("rstrtmgr.dll")]',
  '  static extern int RmEndSession(uint session);',
  '  static void Check(int result) { if (result != 0) throw new Win32Exception(result); }',
  '  public static ProcessInfo[] Holders(string[] files) {',
  '    uint session;',
  '    Check(RmStartSession(out session, 0, Guid.NewGuid().ToString()));',
  '    try {',
  '      Check(RmRegisterResources(session, (uint)files.Length, files, 0, null, 0, null));',
  '      uint needed;',
  '      uint count = 0;',
  '      uint reasons = 0;',
  '      ProcessInfo[] apps = new ProcessInfo[0];',
  '      int result = RmGetList(session, out needed, ref count, null, ref reasons);',
  // ERROR_MORE_DATA: the list grew between the calls, or the first call asked for its size
  '      while (result == 234) {',
  '        apps = new ProcessInfo[needed];',
  '        count = needed;',
  '        result = RmGetList(session, out needed, ref count, apps, ref reasons);',
  '      }',
  '      Check(result);',
  '      Array.Resize(ref apps, (int)count);',
  '      return apps;',
  '    } finally {',
  '      RmEndSession(session);',
  '    }',
  '  }',
  '  public static string TypeName(int type) {',
  '    switch (type) {',
  '      case 1: return "RmMainWindow";',
  '      case 2: return "RmOtherWindow";',
  '      case 3: return "RmService";',
  '      case 4: return "RmExplorer";',
  '      case 5: return "RmConsole";',
  '      case 1000: return "RmCritical";',
  '      default: return "RmUnknownApp";',
  '    }',
  '  }',
  '}',
  "'@",
  `$files = [string[]](ConvertFrom-Json $env:${LOCKED_FILES_VARIABLE})`,
  '$holders = @([LockQuery]::Holders($files) | ForEach-Object {',
  '  [pscustomobject]@{ pid = $_.Process.ProcessId; name = $_.AppName; type = [LockQuery]::TypeName($_.ApplicationType) }',
  '})',
  'ConvertTo-Json -Compress -InputObject $holders'
].join('\n')

/**
The processes the system's restart manager names as holding `files`: one PowerShell query on
Windows, given the list through its environment; elsewhere none, and nothing runs
*/
export async function lockHolders(
  files: readonly string[],
  options: TeardownOptions = {}
): Promise<LockHolder[]> {
  const { platform = process.platform, execFile: run = runFile } = options
  if (platform !== 'win32' || files.length === 0) return []
  const items = await powershellItems(
    run,
    [
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(RESTART_MANAGER_QUERY, 'utf16le').toString('base64')
    ],
    { [LOCKED_FILES_VARIABLE]: JSON.stringify(files) }
  )
  const holders: LockHolder[] = []
  for (const item of items) {
    const pid = valueOf(item, 'pid')
    if (typeof pid === 'number') {
      holders.push({ pid, name: textOf(item, 'name') ?? '', type: textOf(item, 'type') ?? '' })
    }
  }
  return holders
}

/**
What a failed query said: the first line it wrote to its error output, else its error
*/
function reasonOf(error: unknown): string {
  const line = textOf(error, 'stderr')
    ?.split(/\r?\n/)
    .find((text) => text.trim() !== '')
  if (line !== undefined) return line.trim()
  return error instanceof Error ? error.message : String(error)
}

/**
Prints which processes hold the locked files, by the restart manager; a held folder registers
no file there, so the process list names its holder
*/
async function printLockHolders(
  directory: string,
  locked: readonly string[],
  options: TeardownOptions,
  print: (line: string) => void
): Promise<void> {
  const files = locked
    .filter((entry) => !entry.endsWith(path.sep))
    .map((entry) => path.join(directory, entry))
  if (files.length === 0) return
  try {
    const holders = await lockHolders(files, options)
    print(`e2e: rm-holders ${String(holders.length)}`)
    for (const { pid, name, type } of holders) {
      print(`e2e: rm-holder pid=${String(pid)} name=${name} type=${type}`)
    }
  } catch (error) {
    print(`e2e: rm-holders unreadable: ${reasonOf(error)}`)
  }
}

/**
Prints which processes started from the app folders are alive
*/
async function printHolders(
  options: TeardownOptions,
  print: (line: string) => void
): Promise<void> {
  const { appDirectories = [], processes = async () => liveProcesses(options) } = options
  const live = await processes()
  const holders = live.filter(
    ({ executablePath }) =>
      executablePath !== undefined &&
      appDirectories.some((directory) => isWithin(executablePath, directory))
  )
  print(`e2e: holders ${String(holders.length)}`)
  for (const { pid, ppid, name, commandLine = '' } of holders) {
    print(`e2e: holder pid=${String(pid)} ppid=${String(ppid)} name=${name} cmd=${commandLine}`)
  }
}

/**
Retries the removal every 100 ms within the bound and prints how long the folder stayed held
*/
async function printHoldTime(
  directory: string,
  boundMs: number,
  print: (line: string) => void
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < boundMs) {
    await sleep(RETRY_STEP_MS)
    try {
      await rm(directory, { recursive: true, force: true })
      print(`e2e: removable after ${String(Date.now() - start)}`)
      return
    } catch {
      // Still held; the next try follows
    }
  }
  print(`e2e: still held after ${String(Date.now() - start)}`)
}

/**
Deletes a launch's folder. When Windows refuses, prints the files and folders under it that are
held, the processes holding those files, the app processes still alive and how long the folder
stayed held, then rethrows the
original error, so the failure names its holder
*/
export async function removeDirectory(
  directory: string,
  options: TeardownOptions = {}
): Promise<void> {
  const { platform = process.platform, retryBoundMs = RETRY_BOUND_MS, print = printLine } = options
  try {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  } catch (error) {
    const code = codeOf(error)
    if (platform === 'win32' && (code === 'EPERM' || code === 'EBUSY')) {
      const locked = lockedEntries(directory, options)
      print(`e2e: locked after teardown ${String(locked.length)}: ${locked.join(', ')}`)
      await printLockHolders(directory, locked, options, print)
      await printHolders(options, print)
      await printHoldTime(directory, retryBoundMs, print)
    }
    throw error
  }
}
