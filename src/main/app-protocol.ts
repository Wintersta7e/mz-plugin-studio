// Serves the built page from its own origin. A request is answered only when its address, as the
// browser sent it, is one of the files listed at start: no path is ever built from an address, so
// one that names a parent folder, a drive, a device or a stream names nothing.
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Protocol } from 'electron'
import { APP_HOST, APP_SCHEME } from '../shared/app-origin'

/**
A file or folder name that reads the same in a URL, so the lookup never decodes one
*/
const PLAIN_SEGMENT = /^[\w.-]+$/

/**
How many distinct refused paths a handler logs; a page cycling addresses cannot flood the log
*/
const MAX_LOGGED_PATHS = 20

/**
The URL path of every file under `root`. Throws on a name a URL would encode, and on no files.
*/
export function bundledFiles(root: string): ReadonlySet<string> {
  const files = new Set<string>()
  const walk = (folder: string, parent: string): void => {
    const entries = readdirSync(folder, { withFileTypes: true })
    for (const entry of entries) {
      const urlPath = `${parent}/${entry.name}`
      if (!PLAIN_SEGMENT.test(entry.name)) {
        throw new Error(`Bundled file name needs encoding: ${JSON.stringify(urlPath)}`)
      }
      if (entry.isDirectory()) walk(path.join(folder, entry.name), urlPath)
      else files.add(urlPath)
    }
  }
  walk(root, '')
  if (files.size === 0) throw new Error('No bundled files found')
  return files
}

/**
The bundled file a request names, or undefined when it names none
@internal exported for tests
*/
export function resolveBundledFile(
  request: { url: string; method: string },
  files: ReadonlySet<string>
): string | undefined {
  if (request.method !== 'GET' || !URL.canParse(request.url)) return undefined
  const { protocol, host, pathname } = new URL(request.url)
  if (host !== APP_HOST || protocol !== `${APP_SCHEME}:`) return undefined
  // Never decoded: every listed name reads the same in a URL
  return files.has(pathname) ? pathname : undefined
}

/**
Answers the origin's requests: a bundled file with what `fetchFile` reads, anything else with 404.
Each refused path is logged once, without the query or fragment, which may hold anything.
*/
export function createAppHandler(
  root: string,
  files: ReadonlySet<string>,
  dependencies: { fetchFile(url: string): Promise<Response>; logRefused(path: string): void }
): (request: Request) => Promise<Response> {
  const logged = new Set<string>()
  return async (request) => {
    const file = resolveBundledFile(request, files)
    if (file !== undefined)
      return await dependencies.fetchFile(pathToFileURL(path.join(root, file)).href)
    const { pathname } = new URL(request.url)
    if (!logged.has(pathname) && logged.size < MAX_LOGGED_PATHS) {
      logged.add(pathname)
      dependencies.logRefused(pathname)
    }
    return new Response(undefined, { status: 404 })
  }
}

/**
Makes the origin a standard, secure one, as saved data and workers need; call before `ready`
*/
export function registerAppScheme(protocol: Pick<Protocol, 'registerSchemesAsPrivileged'>): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true } }
  ])
}
