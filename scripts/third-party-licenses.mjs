// Writes THIRD_PARTY_LICENSES.md from package-lock.json and the installed packages; --check compares instead;
// --sbom <file> writes the same packages as a CycloneDX 1.6 software bill of materials instead.
// Covered: the lockfile closure of the root `dependencies` (shipped in the app's node_modules) and of every
// package value-imported from src/ (bundled into out/), plus GENERATED_INTO_APP, without electron and Node builtins.
// What else is in the download is kept by hand in OTHER_SOFTWARE, each entry tied to the installed file it was
// checked against: when that file changes, the script fails until the entry has been checked again.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { bundledImports } from './import-reader.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUTPUT = path.join(ROOT, 'THIRD_PARTY_LICENSES.md')
// Build-time packages whose output ships: the app's CSS is generated from them (globals.css)
const GENERATED_INTO_APP = ['tailwindcss', 'tw-animate-css']
// Path aliases from electron.vite.config.ts
const ALIASES = ['@/', '@renderer/']
const BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]))
const SOURCE_FILE = /\.(?:m?[jt]sx?|cjs|css)$/
const LICENSE_FILE_RE = /^(?:licen[cs]e|copying)/i
// The notices a package publishes for the code it vendors, reproduced after its own license
const NOTICES_FILE = 'ThirdPartyNotices.txt'
// Libraries compiled into the binary of a package the app ships: the binary does not carry their
// notices, and the sources that do are left out of the app
const VENDORED_NOTICES = [
  {
    library: 'LevelDB',
    owner: 'classic-level',
    file: 'node_modules/classic-level/deps/leveldb/leveldb-1.20/LICENSE'
  },
  {
    library: 'Snappy',
    owner: 'classic-level',
    file: 'node_modules/classic-level/deps/snappy/snappy/COPYING'
  }
]
// License texts no installed package holds, each a copy of the file its owner publishes
const TEXTS = path.join(ROOT, 'scripts', 'licenses')
// Packages published without a license file, with the text from their repository
const REPOSITORY_TEXTS = new Map([['react-remove-scroll-bar', 'react-remove-scroll-bar.txt']])

/**
What an entry of OTHER_SOFTWARE was checked against: the file holds `text`, has this `sha256`, or has no
line matching `without`.
@typedef {{ file: string, text?: string, sha256?: string, without?: RegExp }} Pin
@typedef {{ name: string, owner: string, pins: Pin[], notice: string[], text?: string }} Software
*/

const BUILD_TOOL = 'node_modules/app-builder-lib'
const TOOLSET = `${BUILD_TOOL}/out/toolsets/windows.js`
/**
The parts the portable exe is built with: the script of its launcher, and no other choice of parts here.
@type {Pin[]}
*/
const LAUNCHER = [
  {
    file: `${BUILD_TOOL}/templates/nsis/portable.nsi`,
    sha256: '80fa75cf8cb68f4999eb92afc9f37f8e5b605cb1c3a077821bbc350a9b907a48'
  },
  {
    file: `${BUILD_TOOL}/templates/nsis/include/extractAppPackage.nsh`,
    sha256: 'e4174388a0f7a1df0b85a0742aa1ea7a4b2b18f9f29dccd6ef10a66212f68148'
  },
  {
    file: 'electron-builder.yml',
    without: /^\s*(?:toolsets|customNsisBinary|customNsisResources|useZip)\s*:/m
  }
]
/**
The archive with NSIS and elevate.exe, by checksum, and that it is the default.
@type {Pin[]}
*/
const NSIS = [
  ...LAUNCHER,
  {
    file: TOOLSET,
    text: '"nsis-3.0.4.1.7z", "9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa"'
  },
  {
    file: TOOLSET,
    text: 'if (nsis === "0.0.0" || nsis == null) {\n        return getLegacyNsisBin();'
  }
]
/**
The archive with the launcher's plug-ins, by checksum, and that it is the default.
@type {Pin[]}
*/
const NSIS_PLUGINS = [
  ...LAUNCHER,
  {
    file: TOOLSET,
    text: '"nsis-resources-3.4.1.7z", "593a9a92ef958321293ac6a2ee61e64bf1bd543142a5bd6b3d310709cc924103"'
  },
  {
    file: TOOLSET,
    text: 'if (nsis === "0.0.0" || nsis == null) {\n        return path.resolve(await getLegacyNsisResourcesBin(), "plugins");'
  }
]
/**
@type {Pin[]}
*/
const ELECTRON = [
  { file: 'node_modules/electron/package.json', text: '"version": "45.' },
  {
    file: `${BUILD_TOOL}/out/electron/ElectronFramework.js`,
    text: 'move("LICENSE", "LICENSE.electron.txt")'
  }
]
const LGPL =
  'GNU Lesser General Public License, version 2.1 or later; its text is at the end of this file.'

/**
@type {Software[]}
*/
const OTHER_SOFTWARE = [
  {
    name: 'Electron, with Chromium and Node.js',
    owner: 'electron',
    pins: ELECTRON,
    notice: [
      'The app runs on Electron. The notices of Electron, Chromium, Node.js and the libraries in them are in',
      "`LICENSE.electron.txt` and `LICENSES.chromium.html`. Both lie beside the app's program file, in the",
      'temporary folder the portable exe unpacks the app to while it runs. Every',
      '[Electron download](https://github.com/electron/electron/releases) has them too, the first as `LICENSE`.'
    ]
  },
  {
    name: 'FFmpeg (`ffmpeg.dll`)',
    owner: 'electron',
    pins: ELECTRON,
    notice: [
      'Part of Electron, a separate library.',
      '',
      `- License: ${LGPL} The notices of its parts are in \`LICENSES.chromium.html\`.`,
      '- Source: https://chromium.googlesource.com/chromium/third_party/ffmpeg, built by',
      '  https://github.com/electron/electron'
    ]
  },
  {
    name: 'Direct3D shader compiler (`d3dcompiler_47.dll`)',
    owner: 'electron',
    pins: ELECTRON,
    notice: [
      'Part of Electron. © Microsoft Corporation. All rights reserved.',
      '',
      '- License: the license terms of the Microsoft Windows SDK, which name it among the files that may be',
      '  distributed with a program: https://learn.microsoft.com/en-us/legal/windows-sdk/redist'
    ]
  },
  {
    name: 'NSIS 3.04 (the launcher in the portable exe, `System.dll`)',
    owner: 'app-builder-lib',
    pins: NSIS,
    notice: [
      'Copyright (C) 1999-2018 Contributors. The launcher unpacks the app and starts it.',
      '',
      '- License: zlib/libpng license, with the parts and terms below.',
      '- Source: https://nsis.sourceforge.io, packed by',
      '  https://github.com/electron-userland/electron-builder-binaries'
    ],
    text: 'nsis.txt'
  },
  {
    name: 'StdUtils 1.14 (`StdUtils.dll`)',
    owner: 'app-builder-lib',
    pins: NSIS_PLUGINS,
    notice: [
      'Copyright (C) 2004-2018 LoRd_MuldeR. The launcher uses this library, a plug-in for NSIS.',
      '',
      `- License: ${LGPL}`,
      '- Source: https://github.com/lordmulder/stdutils/releases/tag/1.14'
    ]
  },
  {
    name: 'Nsis7z 19.00 (`nsis7z.dll`)',
    owner: 'app-builder-lib',
    pins: NSIS_PLUGINS,
    notice: [
      'Copyright (c) 1999-2016 Igor Pavlov, Nik Medved, Marek Mizanin, Stuart Welch. The launcher uses this',
      'library, a plug-in for NSIS made from 7-Zip 19.00.',
      '',
      `- License: ${LGPL} The notice of 7-Zip 19.00 follows.`,
      '- Source: https://nsis.sourceforge.io/Nsis7z_plug-in and https://www.7-zip.org/a/7z1900-src.7z'
    ],
    text: '7-zip.txt'
  },
  {
    name: 'Elevate (`elevate.exe`)',
    owner: 'app-builder-lib',
    pins: NSIS,
    notice: [
      'Copyright (C) 2007 Johannes Passing. The build tool adds it; the app does not use it.',
      '',
      '- License: MIT, in the words of its repository below, where the copyright line was left unfilled. The',
      '  header of its source file names the GNU Lesser General Public License, version 2.1 or later, whose',
      '  text is at the end of this file.',
      '- Source: https://github.com/jpassing/elevate'
    ],
    text: 'elevate.txt'
  },
  {
    name: 'Codicons (`codicon.ttf`)',
    owner: 'monaco-editor',
    pins: [
      {
        file: 'node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf',
        sha256: '64027d2f24db48f81abe77f68c82e6aa70ee50e4827e1b6c3dd2b99170100a14'
      }
    ],
    notice: [
      'Copyright (c) Microsoft Corporation. The icon font of the code editor, unchanged.',
      '',
      '- License: Creative Commons Attribution 4.0 International, https://creativecommons.org/licenses/by/4.0/',
      '- Source: https://github.com/microsoft/vscode-codicons'
    ]
  },
  {
    name: 'Babel helpers (in dompurify)',
    owner: 'dompurify',
    pins: [
      {
        file: 'node_modules/dompurify/dist/purify.es.mjs',
        text: 'regenerator-runtime -- Copyright (c) 2014-present, Facebook, Inc. -- license (MIT): https://github.com/babel/babel/blob/main/packages/babel-helpers/LICENSE'
      }
    ],
    notice: [
      'Copyright (c) 2014-present Sebastian McKenzie and other contributors, and Facebook, Inc.',
      '',
      '- License: MIT',
      '- Source: https://github.com/babel/babel'
    ],
    text: 'babel-helpers.txt'
  },
  {
    name: 'shadcn/ui (buttons, dialogs, lists, tabs and other controls)',
    owner: 'class-variance-authority',
    // Copied into src/renderer/src/components/ui, so no update changes it
    pins: [],
    notice: [
      'Copyright (c) 2023 shadcn. The controls of the app began as copies of this code and were changed since.',
      '',
      '- License: MIT',
      '- Source: https://github.com/shadcn-ui/ui'
    ],
    text: 'shadcn-ui.txt'
  }
]
// Subresource-integrity algorithm names and their CycloneDX names
const HASH_ALGORITHMS = new Map([
  ['sha1', 'SHA-1'],
  ['sha256', 'SHA-256'],
  ['sha384', 'SHA-384'],
  ['sha512', 'SHA-512']
])
// An SPDX license id or expression; anything else is named as free text
const SPDX_EXPRESSION = /^[\w.+\-() ]+$/

/**
@param {unknown} value
@returns {value is Record<string, unknown>}
*/
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
@param {string} file
@returns {unknown}
*/
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

const lockfile = readJson(path.join(ROOT, 'package-lock.json'))
const { packages: lockPackages } = isRecord(lockfile) ? lockfile : {}
if (!isRecord(lockPackages)) throw new TypeError('package-lock.json: packages is not an object')
const lock = lockPackages
const rootManifest = readJson(path.join(ROOT, 'package.json'))
const { dependencies: rootDependencies } = isRecord(rootManifest) ? rootManifest : {}

/**
@param {string} key
@returns {Record<string, unknown>}
*/
function lockEntry(key) {
  const entry = lock[key]
  if (!isRecord(entry)) throw new TypeError(`${key}: not an object in package-lock.json`)
  return entry
}

/**
@param {string} directory
@returns {string[]}
*/
function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(file)
    return SOURCE_FILE.test(entry.name) ? [file] : []
  })
}

/**
@param {string} spec
*/
const isLocal = (spec) =>
  /^[./]/.test(spec) || BUILTINS.has(spec) || ALIASES.some((alias) => spec.startsWith(alias))

function importedPackages() {
  /**
  @type {Set<string>}
  */
  const names = new Set()
  const files = sourceFiles(path.join(ROOT, 'src'))
  for (const file of files) {
    const specifiers = bundledImports(readFileSync(file, 'utf8'))
    for (const specifier of specifiers) {
      const [spec = ''] = specifier.split('?', 1)
      if (isLocal(spec)) continue
      const name = spec
        .split('/')
        .slice(0, spec.startsWith('@') ? 2 : 1)
        .join('/')
      if (name === 'electron') continue
      if (!Object.hasOwn(lock, `node_modules/${name}`)) {
        // The same `/`-separated path on every system
        const shown = path.relative(ROOT, file).split(path.sep).join('/')
        throw new Error(`${shown} imports "${spec}", which is not in package-lock.json`)
      }
      names.add(name)
    }
  }
  return names
}

// npm's lookup: the nearest node_modules/<dependency>, walking up from the dependent's own folder
/**
@param {string} from
@param {string} dependency
@returns {string | undefined}
*/
function resolve(from, dependency) {
  const bases = [from]
  for (let base = from; base;) {
    const index = base.lastIndexOf('/node_modules/')
    base = index === -1 ? '' : base.slice(0, index)
    bases.push(base)
  }
  const keys = bases.map((base) =>
    base ? `${base}/node_modules/${dependency}` : `node_modules/${dependency}`
  )
  return keys.find((key) => Object.hasOwn(lock, key))
}

/**
@param {readonly string[] | ReadonlySet<string>} names
*/
function closure(names) {
  /**
  @type {Set<string>}
  */
  const seen = new Set()
  /**
  @param {string} key
  */
  const visit = (key) => {
    if (seen.has(key)) return
    seen.add(key)
    const entry = lockEntry(key)
    const dependencies = isRecord(entry['dependencies']) ? entry['dependencies'] : {}
    const optional = isRecord(entry['optionalDependencies']) ? entry['optionalDependencies'] : {}
    const all = Object.keys({ ...dependencies, ...optional })
    for (const dependency of all) {
      const found = resolve(key, dependency)
      if (found) visit(found)
      else if (!Object.hasOwn(optional, dependency)) {
        throw new Error(`${key} needs ${dependency}, not in package-lock.json`)
      }
    }
  }
  for (const name of names) visit(`node_modules/${name}`)
  return seen
}

/**
@param {Record<string, unknown>} manifest
@param {string} key
*/
function repository(manifest, key) {
  const { repository: field } = manifest
  const { url } = isRecord(field) ? field : {}
  const raw = typeof field === 'string' ? field : url
  if (!raw) return '—'
  if (typeof raw !== 'string') throw new TypeError(`${key}: repository url is not a string`)
  const normalised = raw
    .replace(/^git\+/, '')
    .replace(/^(?:git|http|ssh):\/\/(?:git@)?/, 'https://')
    .replace(/^git@([^:]+):/, 'https://$1/')
    .replace(/^github:/, 'https://github.com/')
    .replace(/^([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1')
    .replace(/#.*$/, '')
    .replace(/\.git$/, '')
    .replace(/\/$/, '')
  if (!normalised.startsWith('https://')) {
    throw new Error(`${key}: cannot normalise repository "${raw}"`)
  }
  return normalised
}

/**
@typedef {{ license: string, integrity: unknown }} Release
@typedef {{ licenses: Set<string>, repo: string, texts: Set<string>, releases: Map<string, Release> }} Row
*/

/**
@param {string} file
*/
const readText = (file) => readFileSync(file, 'utf8').replaceAll(/\r\n?/g, '\n').trim()

// The order Array#sort uses without a compare function, for strings: by UTF-16 code unit
/**
@param {string} left
@param {string} right
*/
const byCodeUnit = (left, right) => {
  if (left < right) return -1
  return left > right ? 1 : 0
}

/**
A text of TEXTS as a code block.
@param {string} file
*/
const fenced = (file) => ['````text', readText(path.join(TEXTS, file)), '````']

/**
Adds the license texts a package publishes, in file name order, then its notices.
@param {string} directory
@param {Set<string>} texts
*/
function addTexts(directory, texts) {
  const files = readdirSync(directory)
    .filter((file) => LICENSE_FILE_RE.test(file))
    .toSorted(byCodeUnit)
  for (const file of files) texts.add(readText(path.join(directory, file)))
  if (existsSync(path.join(directory, NOTICES_FILE))) {
    texts.add(readText(path.join(directory, NOTICES_FILE)))
  }
}

/**
@returns {Map<string, Row>}
*/
function readPackages() {
  const keys = closure(Object.keys(isRecord(rootDependencies) ? rootDependencies : {}))
  for (const key of closure(importedPackages())) keys.add(key)
  for (const name of GENERATED_INTO_APP) keys.add(`node_modules/${name}`)
  /**
  @type {Map<string, Row>}
  */
  const packages = new Map()
  const sorted = [...keys].toSorted(byCodeUnit)
  for (const key of sorted) {
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length)
    const directory = path.join(ROOT, key)
    if (!existsSync(directory)) {
      throw new Error(`${key} is in package-lock.json but not installed; run npm ci`)
    }
    const parsed = readJson(path.join(directory, 'package.json'))
    const manifest = isRecord(parsed) ? parsed : {}
    /**
    @type {Map<string, Release>}
    */
    const releases = new Map()
    const row = packages.get(name) ?? {
      licenses: new Set(),
      repo: repository(manifest, key),
      texts: new Set(),
      releases
    }
    const entry = lockEntry(key)
    const license = String(entry['license'] ?? manifest['license'] ?? 'UNKNOWN')
    row.licenses.add(license)
    row.releases.set(String(entry['version'] ?? manifest['version'] ?? ''), {
      license,
      integrity: entry['integrity']
    })
    addTexts(directory, row.texts)
    packages.set(name, row)
  }
  return packages
}

/**
@param {Row} row
*/
const licensesOf = (row) => [...row.licenses].toSorted(byCodeUnit).join(', ')

/**
The license text section of each package.
@param {[string, Row][]} rows
@returns {{ lines: string[], texts: number, withoutFile: number }}
*/
function licenseTexts(rows) {
  /**
  @type {string[]}
  */
  const lines = []
  let texts = 0
  let withoutFile = 0
  for (const [name, row] of rows) {
    const repositoryText = REPOSITORY_TEXTS.get(name)
    lines.push('', `### ${name}`, '')
    if (row.texts.size === 0) {
      if (row.repo === '—') {
        throw new Error(`${name}: no license file and no repository to point to`)
      }
      withoutFile++
      lines.push(
        `No license file is published with this package; its package.json declares ${licensesOf(row)}, and its source is at ${row.repo}.`
      )
      if (repositoryText !== undefined) {
        lines.push('The text below is the one in that repository.', '', ...fenced(repositoryText))
      }
    } else if (repositoryText !== undefined) {
      throw new Error(`${name} has a license file now; take it out of REPOSITORY_TEXTS`)
    }
    for (const text of row.texts) {
      texts++
      lines.push('````text', text, '````')
    }
  }
  return { lines, texts, withoutFile }
}

/**
The notice section of each library compiled into a listed package's binary.
@param {ReadonlySet<string>} names the listed packages
*/
function vendoredNotices(names) {
  const vendored = VENDORED_NOTICES.filter(({ owner }) => names.has(owner))
  const lines = vendored.flatMap(({ library, owner, file }) => {
    if (!existsSync(path.join(ROOT, file))) throw new Error(`no ${library} notice at ${file}`)
    const text = readText(path.join(ROOT, file))
    return ['', `### ${library} (in ${owner})`, '', '````text', text, '````']
  })
  return { lines, count: vendored.length }
}

/**
Whether a file still is what an entry was checked against.
@param {Pin} pin
*/
function holds({ file, text, sha256, without }) {
  const target = path.join(ROOT, file)
  if (!existsSync(target)) return false
  const bytes = readFileSync(target)
  if (sha256 !== undefined) return createHash('sha256').update(bytes).digest('hex') === sha256
  const content = bytes.toString('utf8').replaceAll(/\r\n?/g, '\n')
  return text === undefined ? without?.test(content) === false : content.includes(text)
}

/**
The section of each hand-kept entry whose owner is installed. An owner that is not leaves its entries out,
so the committed list no longer matches.
*/
function otherSoftware() {
  const listed = OTHER_SOFTWARE.filter(({ owner }) =>
    existsSync(path.join(ROOT, 'node_modules', owner, 'package.json'))
  )
  const lines = listed.flatMap(({ name, pins, notice, text }) => {
    const moved = pins.find((pin) => !holds(pin))
    if (moved !== undefined) {
      throw new Error(
        `${name}: ${moved.file} is not what this entry was checked against; check what ships and its license, then update OTHER_SOFTWARE`
      )
    }
    return ['', `### ${name}`, '', ...notice, ...(text === undefined ? [] : ['', ...fenced(text)])]
  })
  return { lines, count: listed.length }
}

/**
The CycloneDX hashes of a lockfile `integrity` value.
@param {string} id
@param {unknown} integrity
*/
function hashesOf(id, integrity) {
  if (typeof integrity !== 'string') throw new TypeError(`${id}: no integrity in package-lock.json`)
  return integrity
    .split(' ')
    .filter((item) => item !== '')
    .map((item) => {
      const dash = item.indexOf('-')
      const alg = HASH_ALGORITHMS.get(item.slice(0, dash))
      if (alg === undefined) throw new Error(`${id}: unknown integrity algorithm in ${item}`)
      return { alg, content: Buffer.from(item.slice(dash + 1), 'base64').toString('hex') }
    })
}

/**
One CycloneDX component per package version.
@param {[string, Row][]} rows
*/
function sbomComponents(rows) {
  return rows.flatMap(([name, row]) =>
    [...row.releases]
      .toSorted(([left], [right]) => byCodeUnit(left, right))
      .map(([version, { license, integrity }]) => {
        if (version === '') throw new Error(`${name}: no version in package-lock.json`)
        const id = `${name}@${version}`
        const slash = name.startsWith('@') ? name.indexOf('/') : -1
        const purl = `pkg:npm/${name.replaceAll('@', '%40')}@${encodeURIComponent(version)}`
        const isExpression = SPDX_EXPRESSION.test(license) && license !== 'UNKNOWN'
        return {
          type: 'library',
          'bom-ref': purl,
          ...(slash !== -1 && { group: name.slice(0, slash) }),
          name: name.slice(slash + 1),
          version,
          purl,
          licenses: [isExpression ? { expression: license } : { license: { name: license } }],
          hashes: hashesOf(id, integrity)
        }
      })
  )
}

/**
Writes the CycloneDX bill of materials of the listed packages to `file`.
@param {string | undefined} file
@param {[string, Row][]} rows
@returns {number} the exit status
*/
function writeSbom(file, rows) {
  if (file === undefined || file.startsWith('--')) {
    process.stderr.write('--sbom needs a file to write to\n')
    return 1
  }
  const manifest = isRecord(rootManifest) ? rootManifest : {}
  const name = String(manifest['name'])
  const version = String(manifest['version'])
  const components = sbomComponents(rows)
  const body = {
    version: 1,
    metadata: {
      component: { type: 'application', 'bom-ref': `${name}@${version}`, name, version }
    },
    components
  }
  // SBOM attestation rejects a CycloneDX file without a serial number. A name-based UUID taken
  // from the content keeps the file the same for the same packages.
  const digest = createHash('sha256').update(JSON.stringify(body)).digest()
  digest[6] = (digest.readUInt8(6) & 0x0f) | 0x50
  digest[8] = (digest.readUInt8(8) & 0x3f) | 0x80
  const hex = digest.toString('hex')
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
  const bom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${uuid}`,
    ...body
  }
  writeFileSync(file, `${JSON.stringify(bom, undefined, 2)}\n`)
  process.stdout.write(`sbom components ${components.length}\n`)
  return 0
}

/**
@param {string} generated
@returns {number} the exit status
*/
function check(generated) {
  const committed = existsSync(OUTPUT)
    ? readFileSync(OUTPUT, 'utf8').replaceAll(/\r\n?/g, '\n')
    : ''
  if (committed === generated) return 0
  const committedLines = committed.split('\n')
  const generatedLines = generated.split('\n')
  let line = 0
  while (committedLines[line] === generatedLines[line]) line++
  process.stderr.write(
    `THIRD_PARTY_LICENSES.md is stale from line ${line + 1}; run npm run licenses\n` +
      `  committed: ${committedLines[line] ?? '(end of file)'}\n` +
      `  generated: ${generatedLines[line] ?? '(end of file)'}\n`
  )
  return 1
}

/**
@returns {number} the exit status
*/
function main() {
  const rows = [...readPackages()].toSorted(([left], [right]) => byCodeUnit(left, right))
  const { lines, texts, withoutFile } = licenseTexts(rows)
  const vendored = vendoredNotices(new Set(rows.map(([name]) => name)))
  const other = otherSoftware()
  const out = [
    '# Third-Party Licenses',
    '',
    'MZ Plugin Studio includes the third-party packages below, and its download the',
    '[other software](#other-software-in-the-download) after them. This file is generated by',
    '`npm run licenses`; change the script, not this file.',
    '',
    '| Package | License | Repository |',
    '|---|---|---|',
    ...rows.map(([name, row]) => `| ${name} | ${licensesOf(row)} | ${row.repo} |`),
    '',
    '## License texts',
    '',
    'The license texts the packages above are published with.',
    ...lines,
    ...(vendored.count > 0
      ? [
          '',
          '## Notices of compiled-in libraries',
          '',
          'The libraries below are compiled into the binary of the package named with each.'
        ]
      : []),
    ...vendored.lines,
    ...(other.count > 0
      ? [
          '',
          '## Other software in the download',
          '',
          'The software below is in the download too, but is no npm package of the list above. MZ Plugin Studio',
          'uses the program files and the font unchanged.'
        ]
      : []),
    ...other.lines,
    ...(other.lines.some((line) => line.includes(LGPL))
      ? ['', '## GNU Lesser General Public License, version 2.1', '', ...fenced('lgpl-2.1.txt')]
      : [])
  ]
  const generated = `${out.join('\n')}\n`
  process.stdout.write(
    `third-party licenses: ${rows.length} packages, ${texts} license texts, ${withoutFile} without a license file\nvendored notices ${vendored.count}\nother software ${other.count}\n`
  )
  if (rows.length === 0) return 1
  if (process.argv.includes('--check')) return check(generated)
  const sbom = process.argv.indexOf('--sbom')
  if (sbom !== -1) return writeSbom(process.argv.at(sbom + 1), rows)
  writeFileSync(OUTPUT, generated)
  return 0
}

process.exitCode = main()
