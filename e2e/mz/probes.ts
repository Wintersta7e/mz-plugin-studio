// The scripts the engine probe loads, one per syntax form plus the controls no engine accepts, and
// the check that a record of them says something about syntax. Each script runs its form: an engine
// may check a regular expression's pattern only when the line holding it runs.
import { ENGINE_PROBES } from '../../tests/helpers/engine-probes'
import type { EngineProbeReport, ObserverConfig } from './observer'

const PROBE_CONTROLS = [
  { id: 'unclosed-paren', source: 'return (' },
  // An engine that checks a pattern only when it runs loads this one without a word
  { id: 'unclosed-regexp-group', source: 'return /(/' }
]
const probeFile = (id: string): string => `MzRuntimeProbe_${id.replaceAll('-', '_')}`
const controlFile = (id: string): string => `MzRuntimeControl_${id.replaceAll('-', '_')}`

/**
A script running `source` as the body of a function called once: it ends without an error only in
an engine that accepts the source, whether the engine checks it at load or when it runs.
*/
export const calledScript = (source: string): string =>
  `// Called once, so the engine judges what it checks only at run time\n(function () {\n${source}\n})();\n`

/**
Every script a probe run loads, probes first, by its file name in `js/plugins/` without `.js`.
*/
export const PROBE_SCRIPTS: { file: string; source: string }[] = [
  ...ENGINE_PROBES.map(({ id, source }) => ({ file: probeFile(id), source })),
  ...PROBE_CONTROLS.map(({ id, source }) => ({ file: controlFile(id), source }))
].map(({ file, source }) => ({ file, source: calledScript(source) }))

/**
What the observer is told to load, by the same file names.
*/
export const PROBE_FORMS: NonNullable<ObserverConfig['probes']> = {
  forms: ENGINE_PROBES.map(({ id, year }) => ({ id, year, file: probeFile(id) })),
  controls: PROBE_CONTROLS.map(({ id }) => ({ id, file: controlFile(id) }))
}

/**
`record` when every engine probe has a result, every script that failed did so on a syntax error
and no control was accepted; throws naming what falls short.
*/
export function checkedProbe(record: EngineProbeReport): EngineProbeReport {
  const ids = record.probes.map(({ id }) => id).join(' ')
  if (ids !== ENGINE_PROBES.map(({ id }) => id).join(' ')) {
    throw new Error('the engine probe does not hold one result per probe, in table order')
  }
  if (record.unloaded.length > 0) {
    throw new Error(`the engine did not load the probe scripts of ${record.unloaded.join(', ')}`)
  }
  const compiled = record.controls.filter((control) => control.compiled).map(({ id }) => id)
  if (record.controls.length !== PROBE_CONTROLS.length || compiled.length > 0) {
    throw new Error(
      `the engine compiled the control ${compiled.join(', ')}: its probe results prove nothing`
    )
  }
  const other = [...record.probes, ...record.controls]
    .filter((result) => !result.compiled && !result.error.startsWith('Uncaught SyntaxError: '))
    .map(({ id, error }) => `${id} (${error})`)
  if (other.length > 0) {
    throw new Error(`probe scripts failed on something other than syntax: ${other.join(', ')}`)
  }
  return record
}
