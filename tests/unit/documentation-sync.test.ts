import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  MCP_MAX_VALUE_BYTES,
  MCP_PROTOCOL_VERSIONS,
  MCP_RELAY_FILE,
  MCP_SETTINGS_FILE
} from '../../src/shared/mcp-tools'
import { RELAY_SOURCE } from '../../scripts/compile-relay.mjs'
import { ALL_PARAM_TYPES } from '../../src/shared/types/plugin'
import { closePromptOptions } from '../../src/main/close-prompt'
import { connectionText } from '../../src/main/mcp-connection'
import { CATEGORIES } from '../../src/renderer/src/lib/generator/templates/types'
import { ABOUT_COPY } from '../../src/renderer/src/lib/about-copy'
import { MCP_COPY } from '../../src/renderer/src/lib/mcp-copy'
import { keyedCommands, keyLabel } from '../../src/renderer/src/lib/shortcuts'
import { connectionParts } from '../helpers/mcp-connection-text'
import { TEST_DIRS } from '../helpers/test-directories'
import { readJobs, runs } from '../helpers/workflow-reader'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8')

// Published files whose numbers and names drift; CHANGELOG.md is a dated record and is not checked
const DOCS = [
  'README.md',
  'docs/USER_GUIDE.md',
  'docs/UPGRADING.md',
  'docs/DEVELOPMENT.md',
  'docs/CONTRIBUTING_TEMPLATES.md',
  'SECURITY.md'
]
const ISSUE_TEMPLATES = '.github/ISSUE_TEMPLATE'
// A count before a noun, in three patterns that together match the nouns one pattern listed
const DENYLIST = [
  /\b\d+\+?\s+(?:[\w.&/-]+\s+){0,3}?(?:tests?|suites?|templates?|categories)\b/i,
  /\b\d+\+?\s+(?:[\w.&/-]+\s+){0,3}?(?:classes|methods|(?:parameter\s+)?types|global objects)\b/i,
  /\b\d+\+?\s+(?:[\w.&/-]+\s+){0,3}?(?:names|database types|objects)\b/i,
  /\b(Electron|TypeScript|React|Node(\.js)?|Vite|Tailwind( CSS)?|Monaco|Vitest|Playwright)[\s-]v?\d+/i,
  // The host starts at the line start or after a character no host name holds
  /(?:^|[^\w.-])img\.shields\.io\/badge\/(Electron|React|TypeScript|Node|Vite|Tailwind)/
]

function byCodeUnit(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

const readme = read('README.md')

// Body rows of the first table under `heading` in `text`, the README's by default, as trimmed cells
function tableAfter(heading: string, text = readme): string[][] {
  const lines = text.split(/\r?\n/)
  const start = lines.indexOf(heading)
  if (start === -1) throw new Error(`no "${heading}" heading`)
  const rows: string[][] = []
  const following = lines.slice(start + 1)
  for (const line of following) {
    if (line.startsWith('#')) break
    if (line.startsWith('|'))
      rows.push(
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim())
      )
    else if (rows.length > 0) break
  }
  return rows.slice(2)
}

/**
The text under `heading` of a published file, up to the next heading of its level or above, on one
line, so that words a line end divides are found
*/
function sectionOf(file: string, heading: string): string {
  const lines = read(file).split(/\r?\n/)
  const start = lines.indexOf(heading)
  if (start === -1) throw new Error(`${file}: no "${heading}" heading`)
  const level = heading.indexOf(' ')
  const following = lines.slice(start + 1)
  const end = following.findIndex((line) => {
    const hashes = /^#+(?= )/.exec(line)?.[0].length
    return hashes !== undefined && hashes <= level
  })
  const section = end === -1 ? following : following.slice(0, end)
  return section.join(' ').replaceAll(/\s+/g, ' ')
}

/**
The README's part about checking a download
*/
function downloadCheck(): string {
  const [, part = ''] = readme.split('<summary>Check your download', 2)
  const [text = ''] = part.split('</details>', 1)
  return text
}

/**
The names of the files a release carries, from the command that makes it, with `<version>` for the
version
*/
function releaseFiles(): string[] {
  const lines = readJobs(path.join(ROOT, '.github/workflows/release.yml')).flatMap((job) =>
    runs(job)
  )
  const variables = new Map(
    lines.flatMap((line) => {
      const [, name, value] = /^([A-Z]+)="(dist\/.+)"$/.exec(line) ?? []
      return name === undefined || value === undefined ? [] : [[name, value]]
    })
  )
  const files = lines[lines.findIndex((line) => line.startsWith('--notes-file ')) + 1] ?? ''
  return files.split(' ').map((argument) => {
    const variable = /^"\$([A-Z]+)"$/.exec(argument)?.at(1)
    const file = variable === undefined ? argument : (variables.get(variable) ?? argument)
    return path.posix.basename(file).replace('${VERSION}', '<version>')
  })
}

/**
The string scripts of package.json, by name
*/
function packageScripts(): Map<string, string> {
  const manifest: unknown = JSON.parse(read('package.json'))
  const scripts: unknown =
    typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'scripts') : undefined
  const byName = new Map<string, string>()
  if (typeof scripts === 'object' && scripts !== null)
    for (const name of Object.keys(scripts)) {
      const script: unknown = Reflect.get(scripts, name)
      if (typeof script === 'string') byName.set(name, script)
    }
  return byName
}

const scripts = packageScripts()

/**
`file:line: text` of each line of `file` that `isListed` accepts
*/
function linesWhere(
  file: string,
  lines: string[],
  isListed: (line: string, index: number) => boolean
): string[] {
  return lines
    .map((line, index) => ({ line, index }))
    .filter(({ line, index }) => isListed(line, index))
    .map(({ line, index }) => `${file}:${String(index + 1)}: ${line.trim()}`)
}

/**
The published files scanned for the denylist, the ones missing, and each line it matches
*/
function denylistScan(): { scanned: string[]; missing: string[]; matches: string[] } {
  const directory = path.join(ROOT, ISSUE_TEMPLATES)
  const templates = existsSync(directory)
    ? readdirSync(directory)
        .filter((name) => name.endsWith('.yml'))
        .map((name) => `${ISSUE_TEMPLATES}/${name}`)
    : []
  const missing = [
    ...DOCS.filter((file) => !existsSync(path.join(ROOT, file))),
    ...(templates.length === 0 ? [`${ISSUE_TEMPLATES}/*.yml`] : [])
  ]
  const scanned = [...DOCS, ...templates].filter((file) => existsSync(path.join(ROOT, file)))
  const matches = scanned.flatMap((file) =>
    linesWhere(file, read(file).split(/\r?\n/), (line) => DENYLIST.some((re) => re.test(line)))
  )
  process.stdout.write(
    `docs denylist: files scanned ${String(scanned.length)}, matches ${String(matches.length)}\n`
  )
  return { scanned, missing, matches }
}

/**
The CHANGELOG lines outside code fences that hold a bare `@word` outside a code span. The release
notes are copied from CHANGELOG.md, and GitHub turns a bare @word there into a mention of the
account of that name, notifying it and listing it as a contributor.
*/
function changelogMentions(): { lines: string[]; mentions: string[] } {
  let isFenced = false
  const lines = read('CHANGELOG.md').split(/\r?\n/)
  const prose = lines.map((line) => {
    if (line.trimStart().startsWith('```')) isFenced = !isFenced
    return isFenced ? '' : line.replaceAll(/`[^`]*`/g, '')
  })
  const mentions = linesWhere('CHANGELOG.md', lines, (_line, index) =>
    /(?:^|[^\w`/.])@[A-Z]/i.test(prose[index] ?? '')
  )
  process.stdout.write(
    `changelog mentions: lines scanned ${String(lines.length)}, bare @words ${String(mentions.length)}\n`
  )
  return { lines, mentions }
}

/**
The tsconfigs `npm run typecheck` passes to tsc, through the scripts it runs
*/
function typecheckConfigs(): string[] {
  return (scripts.get('typecheck') ?? '').split('&&').flatMap((command) => {
    const name = /^npm run ([\w:-]+)$/.exec(command.trim())?.at(1)
    const script = name === undefined ? command : (scripts.get(name) ?? '')
    return script
      .matchAll(/ -p (\S+)/g)
      .map(([, file = '']) => file)
      .toArray()
  })
}

/**
The scripts `npm run check` runs
*/
function checkGates(): string[] {
  return Array.from(
    (scripts.get('check') ?? '').matchAll(/npm run ([\w:-]+)/g),
    ([, gate = '']) => gate
  )
}

/**
The tsconfigs among `configs` that are not strict as tsc resolves them, through `extends`
*/
function nonStrictConfigs(configs: string[]): string[] {
  return configs.filter((file) => {
    const parsed = ts.readConfigFile(path.join(ROOT, file), (name) => ts.sys.readFile(name))
    const config: unknown = Reflect.get(parsed, 'config')
    // `extends` resolves from the config's own folder (tools/tsconfig.json is not at the root)
    const base = path.join(ROOT, file, '..')
    return ts.parseJsonConfigFileContent(config, ts.sys, base).options.strict !== true
  })
}

// The numeric initializer of the `const` named `name` in a source file, or undefined
function constNumber(file: string, name: string): number | undefined {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)
  let value: number | undefined
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer !== undefined &&
      ts.isNumericLiteral(node.initializer)
    ) {
      value = Number(node.initializer.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return value
}

describe('the user guide matches the saved-state writer', () => {
  it('the user guide states the longest time a crash can lose edits', () => {
    const delayMs = constNumber('src/renderer/src/stores/persist.ts', 'FLUSH_MAX_DELAY_MS')
    const stated = /can lose up to the last (\d+) seconds of edits/.exec(read('docs/USER_GUIDE.md'))
    process.stdout.write(
      `user guide crash loss: stated ${stated?.at(1) ?? 'nothing'} s, writer ${String(delayMs)} ms\n`
    )

    expect(delayMs).toBeDefined()
    expect(Number(stated?.at(1)) * 1000).toBe(delayMs)
  })
})

describe('the user guide lists the keyboard shortcuts', () => {
  it("the guide's shortcut table lists every key the app has", () => {
    const rows = tableAfter('## Keyboard Shortcuts', read('docs/USER_GUIDE.md'))
    process.stdout.write(`docs: shortcut rows ${String(rows.length)}\n`)

    expect(rows.length).toBeGreaterThan(0)
    expect(rows).toStrictEqual(
      keyedCommands().map(({ key, description }) => [`**${keyLabel(key)}**`, description])
    )
  })
})

describe('the user guide describes the question a closing window asks', () => {
  it("the guide's close-prompt section names the prompt's buttons", () => {
    const [, section = ''] = read('docs/USER_GUIDE.md').split('\n### Closing the Window\n', 2)
    const [text = ''] = section.split(/\n(?:#|---)/, 1)
    const named = text
      .matchAll(/^- \*\*(.+?)\*\*/gm)
      .map((match) => match.at(1))
      .toArray()
    process.stdout.write(`docs: close buttons ${String(named.length)}\n`)

    expect(named.length).toBeGreaterThan(0)
    expect(named).toStrictEqual(closePromptOptions().buttons)
  })
})

describe('the README tells how to check a download', () => {
  it('the checksum command passes over the files of a release that were not downloaded', () => {
    const command = downloadCheck()
      .split('\n')
      .find((line) => line.startsWith('sha256sum '))

    expect(command?.split('#', 1).at(0)?.trim()).toBe('sha256sum -c --ignore-missing SHA256SUMS')
  })

  it('the README names exactly the files a release carries', () => {
    const named = new Set(
      downloadCheck().match(/SHA256SUMS|[\w<>.-]+\.(?:exe|json|md)\b|\bLICENSE\b/g)
    )
    const released = releaseFiles()
    process.stdout.write(
      `README download check: files named ${String(named.size)}, in a release ${String(released.length)}\n`
    )

    expect(released).toContain(MCP_RELAY_FILE)
    expect([...named].toSorted(byCodeUnit)).toStrictEqual(released.toSorted(byCodeUnit))
  })
})

describe('the published docs describe the MCP server', () => {
  const guideHeading = `### ${MCP_COPY.tab} Tab`

  it('the README says how to turn the server on, and which protocol versions it speaks', () => {
    const section = sectionOf('README.md', '## MCP server')
    const { tab, switchLabel, copyConnection } = MCP_COPY
    const wanted = [
      ...[tab, switchLabel, copyConnection].map((name) => `**${name}**`),
      ...[MCP_RELAY_FILE, ...MCP_PROTOCOL_VERSIONS].map((name) => `\`${name}\``),
      'off until you turn it on',
      './docs/USER_GUIDE.md#mcp-tab',
      './SECURITY.md'
    ]
    const unsupported = /speaks only `([\d-]+)` cannot connect/.exec(section)?.at(1)

    expect(wanted.filter((text) => !section.includes(text))).toStrictEqual([])
    expect(unsupported).toBeDefined()
    expect(MCP_PROTOCOL_VERSIONS).not.toContain(unsupported)
    // Where the link to the guide leads
    expect(guideHeading).toBe('### MCP Tab')
    expect(sectionOf('docs/USER_GUIDE.md', guideHeading)).not.toBe('')
  })

  it("the guide's MCP section names the texts of its tab and the longest line a program can read", () => {
    const section = sectionOf('docs/USER_GUIDE.md', guideHeading)
    const { switchLabel, statusBar, statusBarFailed, copyConnection, newKey, newPort } = MCP_COPY
    const names = [switchLabel, statusBar, statusBarFailed, copyConnection, newKey, newPort]
    const stated =
      /longer than about ([\d,]+) characters, or ([\d,]+) of Japanese text,/.exec(section) ?? []
    const [longest, longestJapanese] = stated.slice(1).map((n) => Number(n.replaceAll(',', '')))

    expect(names.filter((name) => !section.includes(`**${name}**`))).toStrictEqual([])
    expect(section).toContain(`\`${MCP_RELAY_FILE}\``)
    expect(longest).toBe(MCP_MAX_VALUE_BYTES)
    // A Japanese character takes three bytes
    expect(longestJapanese).toBe(MCP_MAX_VALUE_BYTES / 3)
  })

  it('the README and the guide say to start the app before the program that connects to it', () => {
    const start = 'Start the app before the other program'
    const guide = sectionOf('docs/USER_GUIDE.md', guideHeading)
    const help = guide.split('If a program does not connect:', 2).at(1)

    expect(sectionOf('README.md', '## MCP server')).toContain(start)
    expect(help).toContain(start)
    expect(help).toContain(`**${MCP_COPY.statusBar}**`)
  })

  it('the development guide says how the relay is compiled, and that Linux never does it', () => {
    const section = sectionOf('docs/DEVELOPMENT.md', '### The MCP relay')

    expect(section).toContain(`\`${RELAY_SOURCE}\``)
    expect(section).toContain('node scripts/compile-relay.mjs')
    expect(section).toContain('On Linux, the tests read its source but never compile or run')
  })

  it('the security policy holds the MCP server in its scope and states its known limits', () => {
    const [scope = '', limits = ''] = sectionOf('SECURITY.md', '## Scope').split(
      'Known limits, not treated as vulnerabilities:',
      2
    )
    const wanted = {
      scope: ['MCP server', 'off until', '`127.0.0.1`', 'access key', '`js/plugins`'],
      limits: [
        'code that your game then runs',
        `\`${MCP_SETTINGS_FILE}\``,
        'not encrypted',
        'the time it was created',
        `**${MCP_COPY.copyConnection}**`,
        `**${MCP_COPY.newKey}**`,
        'clipboard',
        'no known conflicting overwrite',
        'If a file in `js/plugins` is a link',
        'not signed'
      ]
    }

    expect({
      scope: wanted.scope.filter((text) => !scope.includes(text)),
      limits: wanted.limits.filter((text) => !limits.includes(text))
    }).toStrictEqual({ scope: [], limits: [] })
  })

  it('no published text promises more of a save than the app can keep', () => {
    const files = [...DOCS, 'CHANGELOG.md']
    // In the whole text, as a line can end inside the words
    const promises = files.filter((file) => /collision-proof|never\s+overwrites/i.test(read(file)))
    process.stdout.write(
      `docs save promises: files scanned ${String(files.length)}, matches ${String(promises.length)}\n`
    )

    expect(files.length).toBeGreaterThan(0)
    expect(promises).toStrictEqual([])
  })
})

describe('the published docs describe the connection to the MCP server', () => {
  it("the guide shows the JSON that Copy Connection gives, with the relay's folder filled in", async () => {
    expect.assertions(2)

    const section = sectionOf('docs/USER_GUIDE.md', `### ${MCP_COPY.tab} Tab`)
    const shown = Array.from(section.matchAll(/```json (.+?) ```/g), ([, block = '']): unknown =>
      JSON.parse(block)
    )
    const copied = await connectionText(
      { url: 'http://127.0.0.1:50000/mcp', key: '<access key>' },
      String.raw`C:\Data\mz-plugin-studio`,
      { platform: 'win32', portableDirectory: undefined, appData: String.raw`C:\Data` }
    )
    // As the text says to do it: with each backslash of the folder written twice
    const filledIn = copied.replaceAll('<folder>', () => String.raw`C:\\Tools`)

    expect(shown).toHaveLength(2)
    expect(shown).toStrictEqual(connectionParts(filledIn).blocks)
  })
})

// A published file wraps its lines where the app has one
const wordsIn = (file: string): string => read(file).replaceAll(/\s+/g, ' ')

describe('the app and its published docs say the same of the legal side', () => {
  it.each([
    ['README.md', [ABOUT_COPY.trademark, ABOUT_COPY.privacy, MCP_COPY.provider]],
    ['docs/USER_GUIDE.md', [ABOUT_COPY.privacy, MCP_COPY.provider]]
  ])('%s has the sentences the app shows, word for word', (file, sentences) => {
    const text = wordsIn(file)

    expect(sentences.filter((sentence) => !text.includes(sentence))).toStrictEqual([])
  })

  it('the About tab names the copyright holder of the license file and of the exe', () => {
    const { copyright } = ABOUT_COPY

    expect(read('LICENSE').split(/\r?\n/)).toContain(copyright)
    expect(read('electron-builder.yml')).toContain(`copyright: '${copyright}'`)
  })

  it("the guide's section on the About tab names its button", () => {
    const section = sectionOf('docs/USER_GUIDE.md', `### ${ABOUT_COPY.tab} Tab`)

    expect(section).toContain(`**${ABOUT_COPY.readLicenses}**`)
  })

  it('the README and the guide promise the same about who owns a plugin', () => {
    const promise = /Plugins you make with the app are yours\..+? that you open in the app\./
    const [inReadme, inGuide] = ['README.md', 'docs/USER_GUIDE.md'].map((file) =>
      promise.exec(wordsIn(file))?.at(0)
    )

    expect(inReadme).toContain('No notice or credit is needed.')
    expect(inGuide).toBe(inReadme)
  })

  it('both files on contributing state the same terms', () => {
    const terms = /By opening a pull request you agree [^.]+\./
    const [inReadme, inGuide] = ['README.md', 'docs/CONTRIBUTING_TEMPLATES.md'].map((file) =>
      terms.exec(wordsIn(file))?.at(0)
    )

    expect(inReadme).toContain('MIT License')
    expect(inGuide).toBe(inReadme)
  })
})

describe('published docs match the code', () => {
  it(`the README parameter-type table lists all ${String(ALL_PARAM_TYPES.size)} types`, () => {
    const listed = tableAfter('### Parameter Types').flatMap((row) =>
      (row.at(-1) ?? '').split(',').map((type) => type.replaceAll('`', '').trim())
    )
    process.stdout.write(
      `README parameter types: listed ${String(listed.length)}, in the code ${String(ALL_PARAM_TYPES.size)}\n`
    )

    expect(listed.filter((type, index) => listed.indexOf(type) !== index)).toStrictEqual([])
    expect(listed.toSorted(byCodeUnit)).toStrictEqual([...ALL_PARAM_TYPES].toSorted(byCodeUnit))
  })

  it('the README category table names every template category', () => {
    const listed = tableAfter('### Code Template Library').map((row) =>
      (row.at(0) ?? '').replaceAll('**', '')
    )
    const names = CATEGORIES.map((category) => category.name)
    const differing = listed.filter((name) => !names.includes(name))
    process.stdout.write(
      `README template categories: listed ${String(listed.length)}, in the code ${String(names.length)}, differing ${String(differing.length)}\n`
    )

    expect(names.length).toBeGreaterThan(0)
    expect(listed.toSorted(byCodeUnit)).toStrictEqual(names.toSorted(byCodeUnit))
  })

  it('published docs carry no counts, version numbers or version badges', () => {
    const { scanned, missing, matches } = denylistScan()

    expect(scanned.length).toBeGreaterThan(0)
    expect({ missing, matches }).toStrictEqual({ missing: [], matches: [] })
  })

  it('the CHANGELOG writes annotation tags in code spans, so release notes mention no one', () => {
    const { lines, mentions } = changelogMentions()

    expect(lines.length).toBeGreaterThan(0)
    expect(mentions).toStrictEqual([])
  })

  it('the README shows the tsc-strict badge only while every type-checked tsconfig is strict', () => {
    const configs = typecheckConfigs()
    const nonStrict = nonStrictConfigs(configs)
    process.stdout.write(
      `strict badge: tsconfigs ${String(configs.length)}, non-strict ${String(nonStrict.length)}\n`
    )
    const isBadgeShown = /(?:^|[^\w.-])img\.shields\.io\/badge\/tsc-strict\b/.test(readme)

    expect(configs.length).toBeGreaterThan(0)
    // A non-strict tsconfig is wrong only while the badge claims strictness
    expect(isBadgeShown ? nonStrict : []).toStrictEqual([])
  })

  it('the README names every gate `npm run check` runs', () => {
    const gates = checkGates()
    // The paragraph under the Development commands that lists the gates
    const start = readme.indexOf('`npm run check` runs')
    const paragraph = start === -1 ? '' : readme.slice(start, readme.indexOf('\n\n', start))
    const missing = gates.filter((gate) => !paragraph.includes(`\`${gate}\``))

    expect(gates.length).toBeGreaterThan(0)
    expect(missing).toStrictEqual([])
  })

  it('the README stack table names every test folder and the end-to-end suite', () => {
    const tests = tableAfter('## Stack').filter((row) => row.at(0) === 'Tests')

    expect(tests).toHaveLength(1)

    const cells = tests.at(0)?.join(' ') ?? ''
    const named = [...TEST_DIRS.map((directory) => `tests/${directory}/`), 'e2e/']
    const missing = named.filter((folder) => !cells.includes(`\`${folder}\``))
    process.stdout.write(
      `README test folders: named ${String(named.length - missing.length)}/${String(named.length)}\n`
    )

    expect(missing).toStrictEqual([])
  })

  it('the README screenshots and tracked screenshots are the same files', () => {
    const referenced = [...new Set(readme.match(/screenshots\/[\w.-]+\.png/g))].toSorted(byCodeUnit)
    const tracked = execFileSync('git', ['ls-files', '--', 'screenshots/*.png'], {
      cwd: ROOT,
      encoding: 'utf8'
    })
      .split('\n')
      .filter(Boolean)
      .toSorted(byCodeUnit)
    process.stdout.write(
      `README screenshots: referenced ${String(referenced.length)} / tracked ${String(tracked.length)}\n`
    )

    expect(referenced.filter((file) => !existsSync(path.join(ROOT, file)))).toStrictEqual([])
    expect(referenced).toStrictEqual(tracked)
  })
})
