// The license files the app shows: main reads the two it ships with, and the page makes entries of
// them without losing a word of anyone's license.
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readLicenseTexts } from '../../src/main/license-texts'
import {
  licenseEntries,
  searchEntries,
  type LicenseEntry
} from '../../src/renderer/src/lib/license-entries'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8')
const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '')
const titles = (entries: readonly LicenseEntry[]): string[] => entries.map(({ title }) => title)

describe('reading the license files', () => {
  it('gives both files of the app as they are', async () => {
    expect.hasAssertions()

    await expect(readLicenseTexts(ROOT)).resolves.toStrictEqual({
      app: read('LICENSE'),
      thirdParty: read('THIRD_PARTY_LICENSES.md')
    })
  })

  it('says that a file is missing without naming a folder', async () => {
    expect.hasAssertions()

    const folder = await mkdtemp(path.join(tmpdir(), 'license-texts-'))
    try {
      await expect(readLicenseTexts(folder)).rejects.toThrow(
        /^The license files that belong to the app are missing or cannot be read\.$/
      )
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})

describe('the entries of the license files', () => {
  it('hold every line of the files but the fences around the texts', () => {
    const files = { app: read('LICENSE'), thirdParty: read('THIRD_PARTY_LICENSES.md') }
    const entries = licenseEntries(files, 'The app')
    const shown = entries.flatMap(({ title, text }) => [...wordsOf(title), ...wordsOf(text)])
    // A heading's marks are not shown; those inside a license text are
    const marks = entries.length - 1
    const written = wordsOf(files.thirdParty.replaceAll(/^`{4}.*$/gm, ''))
    process.stdout.write(
      `license entries ${String(entries.length)}, words ${String(shown.length)}\n`
    )

    expect(entries.length).toBeGreaterThan(50)
    expect(entries.at(0)).toStrictEqual({
      id: '0 The app',
      title: 'The app',
      text: files.app.trim()
    })
    expect(shown).toHaveLength(2 + wordsOf(files.app).length + written.length - marks)
    expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length)
  })

  it('take a heading inside a license text as part of that text', () => {
    const thirdParty = [
      '# Others',
      'Two of them.',
      '### one',
      '',
      '````text',
      '# The One License',
      '```',
      '<b>as is</b>',
      '````',
      '### two',
      'See one.'
    ].join('\r\n')

    expect(licenseEntries({ app: 'Mine\n', thirdParty }, 'App')).toStrictEqual([
      { id: '0 App', title: 'App', text: 'Mine' },
      { id: '1 Others', title: 'Others', text: 'Two of them.' },
      { id: '2 one', title: 'one', text: '# The One License\n```\n<b>as is</b>' },
      { id: '3 two', title: 'two', text: 'See one.' }
    ])
  })

  it('are found by any word in any case, those named by it first', () => {
    const entries = licenseEntries(
      { app: 'Mine', thirdParty: '# Others\ntwo\n### one\nfree\n### Two\nfree' },
      'App'
    )

    expect(titles(searchEntries(entries, 'TWO'))).toStrictEqual(['Two', 'Others'])
    expect(titles(searchEntries(entries, 'free'))).toStrictEqual(['one', 'Two'])
    expect(titles(searchEntries(entries, 'none'))).toStrictEqual([])
    expect(searchEntries(entries, '')).toStrictEqual(entries)
  })
})
