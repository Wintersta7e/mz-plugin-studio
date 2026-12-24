// Compares pictures pixel by pixel and forgives none. Playwright's own comparison lets a wrong
// pixel on an edge pass as anti-aliasing, even at threshold 0.
import { readFileSync } from 'node:fs'
import type { ElectronApplication, TestInfo } from '@playwright/test'
import { SNAPSHOTS } from './states'

// How many differing pixels a failure names
const NAMED = 5

const compared = new Set<string>()

// A bitmap holds blue, green, red and alpha: read as one number, alpha comes first
const colour = (value: number): string => `#${value.toString(16).padStart(8, '0').slice(2)}`

/**
Counts the pixels that differ between two PNGs of one size and names the first of them
*/
export async function differingPixels(
  app: ElectronApplication,
  one: Buffer,
  other: Buffer
): Promise<{ total: number; count: number; first: string[] }> {
  const { width, total, count, first } = await app.evaluate(
    ({ nativeImage }, { left, right, named }) => {
      const a = nativeImage.createFromBuffer(Buffer.from(left, 'base64'))
      const b = nativeImage.createFromBuffer(Buffer.from(right, 'base64'))
      const size = a.getSize()
      const against = b.getSize()
      if (a.isEmpty() || size.width !== against.width || size.height !== against.height) {
        throw new Error(`two pictures of one size: ${JSON.stringify([size, against])}`)
      }
      const [from, to] = [a.toBitmap(), b.toBitmap()]
      const pixels = Array.from({ length: size.width * size.height }, (_, pixel) => pixel)
      const wrong = pixels.filter((at) => from.readUInt32LE(at * 4) !== to.readUInt32LE(at * 4))
      return {
        width: size.width,
        total: pixels.length,
        count: wrong.length,
        first: wrong.slice(0, named).map((at) => ({
          at,
          is: from.readUInt32LE(at * 4),
          wanted: to.readUInt32LE(at * 4)
        }))
      }
    },
    { left: one.toString('base64'), right: other.toString('base64'), named: NAMED }
  )
  return {
    total,
    count,
    first: first.map(
      ({ at, is, wanted }) =>
        `${String(at % width)},${String(Math.floor(at / width))} is ${colour(is)}, not ${colour(wanted)}`
    )
  }
}

/**
Fails unless `picture` has the pixels of the reference called `name`, and puts both in the report
when it has not
*/
export async function expectReference(
  app: ElectronApplication,
  picture: Buffer,
  name: string,
  testInfo: TestInfo
): Promise<void> {
  const reference = readFileSync(testInfo.snapshotPath(name, { kind: 'screenshot' }))
  const { total, count, first } = await differingPixels(app, picture, reference)
  compared.add(name)
  process.stdout.write(
    `visual: ${name} pixels compared ${String(total)}, differing ${String(count)}\n`
  )
  if (count === 0) return
  // The report shows two attachments named this way side by side
  for (const [role, body] of [
    ['expected', reference],
    ['actual', picture]
  ] as const) {
    await testInfo.attach(`exact-${name.replace('.png', '')}-${role}.png`, {
      body,
      contentType: 'image/png'
    })
  }
  throw new Error(
    `${name}: pixels differing from the reference ${String(count)}: ${first.join('; ')}`
  )
}

/**
Prints how many of the references this process has compared
*/
export function printCompared(): void {
  process.stdout.write(
    `visual: references compared pixel by pixel ${String(compared.size)} of ${String(SNAPSHOTS.length)}\n`
  )
}
