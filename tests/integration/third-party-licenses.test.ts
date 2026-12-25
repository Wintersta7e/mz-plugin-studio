// The license list generator run on throwaway projects: which source imports count as bundled packages.
import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ownImportScanners } from '../helpers/import-scanners'
import type { ExitStatus } from '../helpers/exit-status'

const SCRIPT = path.resolve(process.cwd(), 'scripts/third-party-licenses.mjs')
const ROOT = path.resolve(import.meta.dirname, '..', '..')
// The installed files the entries kept by hand are checked against, and the packages they come with
const BUILD_TOOL = 'node_modules/app-builder-lib'
const TOOLSET = `${BUILD_TOOL}/out/toolsets/windows.js`
const LAUNCHER = `${BUILD_TOOL}/templates/nsis/portable.nsi`
const EXTRACTION = `${BUILD_TOOL}/templates/nsis/include/extractAppPackage.nsh`
const FRAMEWORK = `${BUILD_TOOL}/out/electron/ElectronFramework.js`
const CODICONS = 'node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf'
const PURIFY = 'node_modules/dompurify/dist/purify.es.mjs'
const ELECTRON = 'node_modules/electron/package.json'
const BUILD_CONFIG = 'electron-builder.yml'
const CHECKED = [
  TOOLSET,
  LAUNCHER,
  EXTRACTION,
  FRAMEWORK,
  CODICONS,
  PURIFY,
  ELECTRON,
  BUILD_CONFIG,
  `${BUILD_TOOL}/package.json`,
  'node_modules/monaco-editor/package.json',
  'node_modules/dompurify/package.json',
  'node_modules/class-variance-authority/package.json'
]
// The script always lists these build-time packages, so every fixture installs them
const ALWAYS = ['tailwindcss', 'tw-animate-css']
const projects: string[] = []

interface Run {
  status: ExitStatus
  stdout: string
  stderr: string
}

function write(directory: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
  writeFileSync(path.join(directory, file), text)
}

interface Project {
  source?: string
  dependencies?: Record<string, string>
  files?: Record<string, string>
  // Installs the checked files too, one of them changed
  software?: { file?: string; change?: (text: string) => string }
}

// A project whose only source file holds `source`, with `value-pkg` and its dependencies installed
function run({ source = '', dependencies = {}, files = {}, software }: Project): Run {
  const directory = mkdtempSync(path.join(tmpdir(), 'third-party-licenses-'))
  projects.push(directory)
  mkdirSync(path.join(directory, 'scripts'))
  const script = path.join(directory, 'scripts/third-party-licenses.mjs')
  copyFileSync(SCRIPT, script)
  copyFileSync(
    path.join(path.dirname(SCRIPT), 'import-reader.mjs'),
    path.join(directory, 'scripts/import-reader.mjs')
  )
  cpSync(path.join(path.dirname(SCRIPT), 'licenses'), path.join(directory, 'scripts/licenses'), {
    recursive: true
  })
  const installed = [...ALWAYS, 'value-pkg', ...Object.keys(dependencies)]
  const lock = {
    packages: Object.fromEntries(installed.map((n) => [`node_modules/${n}`, { license: 'MIT' }]))
  }
  write(directory, 'package.json', JSON.stringify({ dependencies }))
  write(directory, 'package-lock.json', JSON.stringify(lock))
  for (const name of installed) {
    write(
      directory,
      `node_modules/${name}/package.json`,
      JSON.stringify({ name, repository: `example/${name}` })
    )
  }
  write(directory, 'src/a.ts', source)
  for (const [file, text] of Object.entries(files)) write(directory, file, text)
  if (software !== undefined) {
    const { file: changed, change = (text: string): string => text } = software
    for (const file of CHECKED) {
      // One character per byte, so the font passes through unharmed
      const text = readFileSync(path.join(ROOT, file), 'latin1')
      mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
      writeFileSync(path.join(directory, file), file === changed ? change(text) : text, 'latin1')
    }
  }
  const result = spawnSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const listed = (n: string): string =>
  `third-party licenses: ${n} packages, 0 license texts, ${n} without a license file\nvendored notices 0\nother software 0\n`

const writtenList = (): string =>
  readFileSync(path.join(projects.at(-1) ?? '', 'THIRD_PARTY_LICENSES.md'), 'utf8')

const append = (text: string): string => `${text} `

const LEVEL = { 'classic-level': '1.0.0' }
const NOTICES = {
  'node_modules/classic-level/deps/leveldb/leveldb-1.20/LICENSE': 'Copyright of the first library',
  'node_modules/classic-level/deps/snappy/snappy/COPYING': 'Copyright of the second library'
}

describe('third-party-licenses source imports', () => {
  afterEach(() => {
    for (const directory of projects.splice(0)) rmSync(directory, { recursive: true, force: true })
  })

  it.each([
    ['a value import', "import value from 'value-pkg'\n"],
    ['a value import after two spaces', "import  value from 'value-pkg'\n"],
    ['a re-export after two spaces', "export  * from 'value-pkg'\n"]
  ])('lists the package of %s', (_name, source) => {
    expect(run({ source })).toStrictEqual({ status: 0, stdout: listed('3'), stderr: '' })
  })

  it.each([
    ['a type import after two spaces', "import  type { A } from 'absent'\n"],
    ['a type re-export after two spaces', "export  type { A } from 'absent'\n"],
    ['an export with no clause', "export  from 'absent'\n"],
    ['an import with no clause', "import   from 'absent'\n"]
  ])('ignores %s', (_name, source) => {
    expect(run({ source })).toStrictEqual({ status: 0, stdout: listed('2'), stderr: '' })
  })

  it('fails on a value import missing from the lockfile', () => {
    const result = run({ source: "import  value from 'absent'\n" })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/a.ts imports "absent", which is not in package-lock.json')
  })

  it('reproduces the notices of the code a native module is compiled from', () => {
    const { status, stdout } = run({ dependencies: LEVEL, files: NOTICES })
    const list = writtenList()

    expect(stdout).toContain('\nvendored notices 2\n')
    expect(Object.values(NOTICES).filter((notice) => !list.includes(notice))).toStrictEqual([])
    expect(status).toBe(0)
  })

  it('fails when a notice of that code is not where the package kept it', () => {
    const { status, stderr } = run({ dependencies: LEVEL })

    expect(stderr).toContain(`no LevelDB notice at ${Object.keys(NOTICES).at(0) ?? ''}`)
    expect(status).toBe(1)
  })

  it('reproduces the license of a package that ships in node_modules', () => {
    const { status } = run({
      dependencies: { shipped: '1.0.0' },
      files: { 'node_modules/shipped/LICENSE': 'Terms of the shipped package' }
    })

    expect(writtenList()).toContain('### shipped\n\n````text\nTerms of the shipped package\n````')
    expect(status).toBe(0)
  })

  it('takes the license of a package without one from its repository, until it has one', () => {
    const dependencies = { 'react-remove-scroll-bar': '2.3.8' }

    expect(run({ dependencies }).status).toBe(0)
    expect(writtenList()).toContain(
      'in that repository.\n\n````text\nMIT License\n\nCopyright (c) '
    )

    const published = run({
      dependencies,
      files: { 'node_modules/react-remove-scroll-bar/LICENSE': 'Terms' }
    })

    expect(published.stderr).toContain('react-remove-scroll-bar has a license file now')
    expect(published.status).toBe(1)
  })

  it('reads imports through the shared reader and declares no scanner of its own', () => {
    expect(ownImportScanners('scripts/third-party-licenses.mjs')).toBe(
      'import scanners declared in scripts/third-party-licenses.mjs: 0 of 18 counted (); shared reader imported: true'
    )
  })
})

describe('third-party-licenses other software in the download', () => {
  afterEach(() => {
    for (const directory of projects.splice(0)) rmSync(directory, { recursive: true, force: true })
  })

  it('names each part that is no npm package, with the texts its license asks for', () => {
    const { status, stdout, stderr } = run({ software: {} })
    const list = writtenList()

    expect(stderr).toBe('')
    expect(stdout).toContain('\nother software 10\n')
    expect(
      [
        'elevate.exe',
        'nsis7z.dll',
        'StdUtils.dll',
        'System.dll',
        'codicon.ttf',
        'ffmpeg.dll',
        'd3dcompiler_47.dll',
        'LICENSES.chromium.html',
        'unRAR license restriction',
        'ZLIB/LIBPNG LICENSE',
        'regenerator*',
        'Copyright (c) 2023 shadcn',
        'GNU LESSER GENERAL PUBLIC LICENSE\n                       Version 2.1, February 1999'
      ].filter((text) => !list.includes(text))
    ).toStrictEqual([])
    expect(status).toBe(0)
  })

  it.each([
    ['the NSIS archive', 'NSIS', TOOLSET, (t: string) => t.replace('9877df90', '00000000')],
    ['the plug-in archive', 'StdUtils', TOOLSET, (t: string) => t.replace('593a9a92', '00000000')],
    ['its default parts', 'NSIS', TOOLSET, (t: string) => t.replaceAll('|| nsis == null', '')],
    ['the launcher', 'NSIS', LAUNCHER, append],
    ['how the launcher unpacks', 'NSIS', EXTRACTION, append],
    [
      'the name of a notice file',
      'Electron',
      FRAMEWORK,
      (t: string) => t.replaceAll('.electron.txt', '')
    ],
    ['the Electron major version', 'Electron', ELECTRON, (t: string) => t.replace('"45.', '"46.')],
    ['the icon font', 'Codicons', CODICONS, append],
    [
      'the helpers in a package',
      'Babel',
      PURIFY,
      (t: string) => t.replace('regenerator-runtime', '')
    ],
    [
      'the parts this app asks for',
      'NSIS',
      BUILD_CONFIG,
      (t: string) => `${t}toolsets:\n  nsis: 1.2.1\n`
    ]
  ])('fails when an update changes %s', (_name, entry, file, change) => {
    const { status, stderr } = run({ software: { file, change } })
    const message = stderr.split('\n').find((line) => line.startsWith('Error: ')) ?? ''

    expect(message).toContain(`: ${file} is not what this entry was checked against`)
    expect(message.startsWith(`Error: ${entry}`)).toBe(true)
    expect(status).toBe(1)
  })
})
