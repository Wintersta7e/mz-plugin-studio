// The license list generator run on throwaway projects: which source imports count as bundled packages.
import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ownImportScanners } from '../helpers/import-scanners'
import type { ExitStatus } from '../helpers/exit-status'

const SCRIPT = path.resolve(process.cwd(), 'scripts/third-party-licenses.mjs')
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
}

// A project whose only source file holds `source`, with `value-pkg` and its dependencies installed
function run({ source = '', dependencies = {}, files = {} }: Project): Run {
  const directory = mkdtempSync(path.join(tmpdir(), 'third-party-licenses-'))
  projects.push(directory)
  mkdirSync(path.join(directory, 'scripts'))
  const script = path.join(directory, 'scripts/third-party-licenses.mjs')
  copyFileSync(SCRIPT, script)
  copyFileSync(
    path.join(path.dirname(SCRIPT), 'import-reader.mjs'),
    path.join(directory, 'scripts/import-reader.mjs')
  )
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
  const result = spawnSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const listed = (n: string): string =>
  `third-party licenses: ${n} packages, 0 license texts, ${n} without a license file\nvendored notices 0\n`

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
    const list = readFileSync(path.join(projects.at(-1) ?? '', 'THIRD_PARTY_LICENSES.md'), 'utf8')

    expect(stdout).toContain('\nvendored notices 2\n')
    expect(Object.values(NOTICES).filter((notice) => !list.includes(notice))).toStrictEqual([])
    expect(status).toBe(0)
  })

  it('fails when a notice of that code is not where the package kept it', () => {
    const { status, stderr } = run({ dependencies: LEVEL })

    expect(stderr).toContain(`no LevelDB notice at ${Object.keys(NOTICES).at(0) ?? ''}`)
    expect(status).toBe(1)
  })

  it('reads imports through the shared reader and declares no scanner of its own', () => {
    expect(ownImportScanners('scripts/third-party-licenses.mjs')).toBe(
      'import scanners declared in scripts/third-party-licenses.mjs: 0 of 18 counted (); shared reader imported: true'
    )
  })
})
