// Carries what the page's content policy refuses to the app's log, where a user can find it: the
// browser itself tells only the developer tools

/**
How many distinct refusals reach the log; a page that keeps trying cannot flood it
*/
const MAX_LOGGED_VIOLATIONS = 20

/**
Logs each distinct pair of directive and blocked address refused on `target` once, up to `limit`
*/
export function forwardPolicyViolations(
  target: EventTarget,
  log: { warn(...args: unknown[]): void },
  limit = MAX_LOGGED_VIOLATIONS
): void {
  const logged = new Set<string>()
  target.addEventListener('securitypolicyviolation', (event) => {
    const directive: unknown = Reflect.get(event, 'effectiveDirective')
    const blocked: unknown = Reflect.get(event, 'blockedURI')
    const refusal = `${String(directive)} ${String(blocked)}`
    if (logged.has(refusal) || logged.size >= limit) return
    logged.add(refusal)
    log.warn(`Content policy refused: ${refusal}`)
  })
}
