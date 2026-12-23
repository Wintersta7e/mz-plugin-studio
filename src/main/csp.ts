// Content Security Policy and the page's file requests. The app ships everything it loads, so the
// page may load only its own files; the dev server additionally needs inline scripts and eval for
// hot reload, and its socket. Workers start from the page's own files too, never from a blob.
// The built page also sends no plain text to a script or markup sink: only the policies named below
// may vouch for one.
import type { Session } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The page's own policy (`default`, in the renderer's trusted-types module), then those the code
// editor and its HTML sanitizer make, each once
const TRUSTED_TYPES_POLICIES = [
  'default',
  'defaultWorkerFactory',
  'diffEditorWidget',
  'diffReview',
  'domLineBreaksComputer',
  'dompurify',
  'editorGhostText',
  'editorViewLayer',
  'richScreenReaderContent',
  'standaloneColorizer',
  'stickyScrollViewLayer',
  'tokenizeToString'
]

/**
@internal exported for tests
*/
export function buildCsp({ devServer }: { devServer: boolean }): string {
  return [
    "default-src 'none'",
    devServer ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    ...(devServer ? ["connect-src 'self' ws://localhost:*"] : []),
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    ...(devServer
      ? []
      : ["require-trusted-types-for 'script'", `trusted-types ${TRUSTED_TYPES_POLICIES.join(' ')}`])
  ].join('; ')
}

export const PRODUCTION_CSP = buildCsp({ devServer: false })
export const DEV_SERVER_CSP = buildCsp({ devServer: true })

/**
How many distinct refused addresses a filter logs; a page cycling them cannot flood the log
*/
const MAX_LOGGED_URLS = 20

/**
True when a `file:` URL names a path inside the renderer folder; any unreadable URL is not
@internal exported for tests
*/
export function isFileRequestAllowed(
  url: string,
  rendererRoot: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  try {
    const isWindows = platform === 'win32'
    const target = fileURLToPath(url, { windows: isWindows })
    const relative = isWindows
      ? path.win32.relative(rendererRoot.toLowerCase(), target.toLowerCase())
      : path.posix.relative(rendererRoot, target)
    const platformPath = isWindows ? path.win32 : path.posix
    return relative.split(platformPath.sep)[0] !== '..' && !platformPath.isAbsolute(relative)
  } catch {
    return false
  }
}

/**
Decides every `file:` request in the session: only main's own reads of the renderer folder, which
serve the page's origin, go through. They come as `other` and name no window; no page is loaded from
disk, so whatever a page or a worker asks of `file:` is cancelled. Each refused address goes to
`logRefused` once.
*/
export function installFileRequestFilter(
  session: Session,
  rendererRoot: string,
  logRefused: (url: string) => void
): void {
  const logged = new Set<string>()
  session.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (details, callback) => {
    const { url, resourceType, webContentsId } = details
    const isOwnRead = resourceType === 'other' && webContentsId === undefined
    const isAllowed = isOwnRead && isFileRequestAllowed(url, rendererRoot)
    if (!isAllowed && !logged.has(url) && logged.size < MAX_LOGGED_URLS) {
      logged.add(url)
      logRefused(url)
    }
    callback({ cancel: !isAllowed })
  })
}
