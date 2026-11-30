// The folders a pick in the folder dialog may name its project by: the pick and up to two
// folders above it, never a drive, filesystem or network share root. Both platforms' path rules
// run on any host.
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { projectRootCandidates } from '../../src/main/ipc/dialog'
import type { PlatformPath } from '../../src/shared/path-safety'
import { afterAllTests } from '../helpers/after-all-tests'

const counted = { posix: 0, win32: 0 }

function candidateRowProblems(): string[] {
  process.stdout.write(
    `candidate rows: posix ${String(counted.posix)}, win32 ${String(counted.win32)}\n`
  )
  return [
    ...(counted.posix > 0 ? [] : ['no posix row ran']),
    ...(counted.win32 > 0 ? [] : ['no win32 row ran'])
  ]
}

/**
The candidates of `picked`, each checked to be no root, at most three
*/
function candidatesOf(picked: string, pathImpl: PlatformPath): string[] {
  const candidates = projectRootCandidates(picked, pathImpl)

  expect(candidates.length).toBeLessThanOrEqual(3)
  expect(
    candidates.filter((candidate) => pathImpl.parse(candidate).root === candidate)
  ).toStrictEqual([])

  return candidates
}

describe('project folder candidates of a pick', () => {
  afterAll(afterAllTests(candidateRowProblems))

  it.each([
    ['/Proj', ['/Proj']],
    ['/Proj/js/plugins', ['/Proj/js/plugins', '/Proj/js', '/Proj']],
    [
      '/Games/Proj/js/plugins/sub',
      ['/Games/Proj/js/plugins/sub', '/Games/Proj/js/plugins', '/Games/Proj/js']
    ],
    ['/Games/Proj/', ['/Games/Proj', '/Games']],
    ['/', []]
  ])('posix: %s gives %j', (picked, expected) => {
    expect.hasAssertions()

    counted.posix += 1

    expect(candidatesOf(picked, path.posix)).toStrictEqual(expected)
  })

  it.each([
    ['E:\\', []],
    ['E:\\Proj', ['E:\\Proj']],
    ['E:\\Proj\\js', ['E:\\Proj\\js', 'E:\\Proj']],
    [
      '\\\\host\\share\\proj\\js\\plugins',
      ['\\\\host\\share\\proj\\js\\plugins', '\\\\host\\share\\proj\\js', '\\\\host\\share\\proj']
    ],
    ['\\\\host\\share\\proj\\js', ['\\\\host\\share\\proj\\js', '\\\\host\\share\\proj']],
    ['\\\\host\\share\\', []],
    ['E:\\Games\\Proj\\', ['E:\\Games\\Proj', 'E:\\Games']],
    ['e:\\proj\\js', ['e:\\proj\\js', 'e:\\proj']]
  ])('win32: %s gives %j', (picked, expected) => {
    expect.hasAssertions()

    counted.win32 += 1

    expect(candidatesOf(picked, path.win32)).toStrictEqual(expected)
  })
})
