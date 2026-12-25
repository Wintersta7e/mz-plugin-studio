// The icon files the app ships are made from the drawings in art/. Windows takes the size it needs
// from the .ico; the window takes the .png.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const RESOURCES = fileURLToPath(new URL('../../resources/', import.meta.url))
const ico = readFileSync(path.join(RESOURCES, 'icon.ico'))
const png = readFileSync(path.join(RESOURCES, 'icon.png'))

const PNG_SIGNATURE = '89504e470d0a1a0a'
const RGBA = 6

interface Picture {
  width: number
  height: number
  bits: number
  hasAlpha: boolean
  coding: 'bitmap' | 'png'
}

interface Chunk {
  type: string
  data: Buffer
}

/**
Every chunk of a PNG file, in order
*/
function chunksOf(file: Buffer): Chunk[] {
  const chunks: Chunk[] = []
  let offset = PNG_SIGNATURE.length / 2
  while (offset < file.length) {
    const start = offset + 8
    const end = start + file.readUInt32BE(offset)
    chunks.push({
      type: file.toString('latin1', offset + 4, start),
      data: file.subarray(start, end)
    })
    // The checksum follows the data
    offset = end + 4
  }
  return chunks
}

function isPng(file: Buffer): boolean {
  return file.toString('hex', 0, PNG_SIGNATURE.length / 2) === PNG_SIGNATURE
}

function readPng(file: Buffer): Picture {
  const header = chunksOf(file).find(({ type }) => type === 'IHDR')
  if (header === undefined) throw new Error('a PNG without a header')
  const hasAlpha = header.data.readUInt8(9) === RGBA
  return {
    width: header.data.readUInt32BE(0),
    height: header.data.readUInt32BE(4),
    bits: header.data.readUInt8(8) * (hasAlpha ? 4 : 3),
    hasAlpha,
    coding: 'png'
  }
}

/**
A bitmap inside an icon: its header counts the picture's rows twice, for the mask after them
*/
function readBitmap(file: Buffer): Picture {
  const bits = file.readUInt16LE(14)
  return {
    width: file.readInt32LE(4),
    height: file.readInt32LE(8) / 2,
    bits,
    hasAlpha: bits === 32,
    coding: 'bitmap'
  }
}

/**
Each picture an icon file holds, as its own header describes it, beside the size its entry in the
directory names, where 0 stands for 256
*/
function picturesOf(file: Buffer): { listed: number[]; picture: Picture }[] {
  return Array.from({ length: file.readUInt16LE(4) }, (_, index) => {
    const entry = 6 + index * 16
    const start = file.readUInt32LE(entry + 12)
    const data = file.subarray(start, start + file.readUInt32LE(entry + 8))
    const listed = [file.readUInt8(entry), file.readUInt8(entry + 1)].map((size) => size || 256)
    return { listed, picture: isPng(data) ? readPng(data) : readBitmap(data) }
  })
}

describe('app icon', () => {
  it('has a picture for each size Windows asks for, only the largest compressed', () => {
    expect.hasAssertions()

    const expected = [16, 20, 24, 32, 40, 48, 64, 128, 256].map((size) => ({
      listed: [size, size],
      picture: {
        width: size,
        height: size,
        bits: 32,
        hasAlpha: true,
        coding: size === 256 ? 'png' : 'bitmap'
      }
    }))

    expect(picturesOf(ico)).toStrictEqual(expected)
  })

  it('has a window picture of 1024 pixels with an alpha channel', () => {
    expect.hasAssertions()

    expect(isPng(png)).toBe(true)
    expect(readPng(png)).toStrictEqual({
      width: 1024,
      height: 1024,
      bits: 32,
      hasAlpha: true,
      coding: 'png'
    })
  })

  it('carries no metadata of the program that made it', () => {
    expect.hasAssertions()

    const types = new Set(chunksOf(png).map(({ type }) => type))

    expect([...types]).toStrictEqual(['IHDR', 'bKGD', 'IDAT', 'IEND'])
  })
})
