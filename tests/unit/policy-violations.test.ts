// What the page's content policy refuses reaches the log: one line per directive and address, up
// to a bound, so a page that keeps trying cannot flood it
import { describe, expect, it } from 'vitest'
import { forwardPolicyViolations } from '../../src/renderer/src/lib/policy-violations'

/**
A target with the forwarder installed, a way to raise a refusal on it, and the lines it logged
*/
function forwarding(limit?: number) {
  const target = new EventTarget()
  const lines: string[] = []
  const log = {
    warn: (...parts: unknown[]): void => {
      lines.push(parts.join(' '))
    }
  }
  if (limit === undefined) forwardPolicyViolations(target, log)
  else forwardPolicyViolations(target, log, limit)
  const refuse = (effectiveDirective: string, blockedURI: string): void => {
    const event = new Event('securitypolicyviolation')
    target.dispatchEvent(Object.assign(event, { effectiveDirective, blockedURI }))
  }
  return { lines, refuse }
}

describe('forwarding policy violations to the log', () => {
  it('logs one line per distinct directive and blocked address', () => {
    const { lines, refuse } = forwarding()
    refuse('script-src-elem', 'inline')
    refuse('script-src-elem', 'inline')
    refuse('script-src', 'inline')
    refuse('script-src-elem', 'https://example.invalid/x.js')
    refuse('script-src-elem', 'inline')

    expect(lines).toStrictEqual([
      'Content policy refused: script-src-elem inline',
      'Content policy refused: script-src inline',
      'Content policy refused: script-src-elem https://example.invalid/x.js'
    ])
  })

  it('stops after 20 distinct refusals', () => {
    const { lines, refuse } = forwarding()
    for (let n = 0; n < 30; n++) refuse('img-src', `https://example.invalid/${String(n)}.png`)
    process.stdout.write(`policy violations: raised 30, logged ${String(lines.length)}\n`)

    expect(lines).toHaveLength(20)
    expect(lines.at(-1)).toBe('Content policy refused: img-src https://example.invalid/19.png')
  })

  it('takes another bound', () => {
    const { lines, refuse } = forwarding(1)
    refuse('img-src', 'a')
    refuse('img-src', 'b')

    expect(lines).toStrictEqual(['Content policy refused: img-src a'])
  })
})
