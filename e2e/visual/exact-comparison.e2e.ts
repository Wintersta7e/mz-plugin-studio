// The comparison forgives no pixel, not even one on an edge that passes for anti-aliasing.
import { readFileSync } from 'node:fs'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from '../fixtures/app'
import { expectReference } from './pictures'
import { snapshotName } from './states'

/**
Copies a PNG with one pixel changed by one step of one colour: the first that lies between a darker
and a lighter neighbour, as on a smoothed edge
*/
async function withWrongEdgePixel(
  app: ElectronApplication,
  png: Buffer
): Promise<{ copy: Buffer; at: string }> {
  const { copy, at } = await app.evaluate(({ nativeImage }, encoded) => {
    const image = nativeImage.createFromBuffer(Buffer.from(encoded, 'base64'))
    const { width, height } = image.getSize()
    const bitmap = image.toBitmap()
    const green = (pixel: number): number => bitmap.readUInt8(pixel * 4 + 1)
    const isEdge = (pixel: number): boolean =>
      green(pixel - 1) < green(pixel) && green(pixel) < green(pixel + 1)
    const edge = Array.from({ length: width * height }, (_, pixel) => pixel).find(
      (pixel) => pixel % width > 0 && pixel % width < width - 1 && isEdge(pixel)
    )
    if (edge === undefined) throw new Error('a picture with an edge')
    bitmap.writeUInt8(green(edge) - 1, edge * 4 + 1)
    return {
      copy: nativeImage.createFromBitmap(bitmap, { width, height }).toPNG().toString('base64'),
      at: `${String(edge % width)},${String(Math.floor(edge / width))}`
    }
  }, png.toString('base64'))
  return { copy: Buffer.from(copy, 'base64'), at }
}

test('one wrong pixel on an edge is a difference', async ({ twin }, testInfo) => {
  const name = snapshotName('code', 'light')
  const reference = readFileSync(testInfo.snapshotPath(name, { kind: 'screenshot' }))
  const { copy, at } = await withWrongEdgePixel(twin.app, reference)
  process.stdout.write(`visual: ${name} copied with a wrong pixel at ${at}\n`)

  await expect(expectReference(twin.app, copy, name, testInfo)).rejects.toThrow(
    `${name}: pixels differing from the reference 1: ${at} is #`
  )
})
