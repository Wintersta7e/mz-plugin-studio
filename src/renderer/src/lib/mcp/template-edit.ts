// Runs a code template for a client, with the values the template dialog would start from where the
// client gives none.
import type { McpEditOperation } from '../../../../shared/mcp-tools'
import type { PluginEditOperation } from '../../stores/plugin-edits'
import type { TemplateRegistry } from '../generator/templates'
import { startValues } from '../template-values'
import type { Refusal } from './refusals'

/**
Why a template cannot be inserted, and what the client does about it
*/
interface TemplateProblem {
  ok: false
  kind: Refusal['kind']
  reason: string
  next: string
}

/**
Most problems of one template a refusal names, and the longest part of each: a name or a value in
it is the client's and can be of any length
*/
const MOST_NAMED = 5
const MOST_CHARS = 150

const named = (problems: readonly string[], separator: string): string =>
  problems
    .slice(0, MOST_NAMED)
    .map((problem) => problem.slice(0, MOST_CHARS))
    .join(separator)

const badValues = (reason: string): TemplateProblem => ({
  ok: false,
  kind: 'invalid-template-values',
  reason,
  next: 'Call list_templates with this templateId, correct the values by the fields it gives, each with its id and its label, and send the whole list again.'
})

/**
The edit that inserts a template into a plugin of this name, or why there is none
*/
export function templateEdit(
  { getTemplate, getTemplateDefaults, validateTemplateValues }: TemplateRegistry,
  { op, templateId, values: given }: McpEditOperation<'insertTemplate'>,
  pluginName: string
): TemplateProblem | { ok: true; edit: PluginEditOperation<'insertTemplate'> } {
  const template = getTemplate(templateId)
  if (template === undefined) {
    return {
      ok: false,
      kind: 'unknown-template',
      reason: 'names a template there is not',
      next: 'Call list_templates without templateId for the ids, correct templateId and send the whole list again.'
    }
  }
  const known = new Set(template.fields.map(({ id }) => id))
  const unknown = Object.keys(given).filter((id) => !known.has(id))
  if (unknown.length > 0) {
    return badValues(`gives fields the template does not have: ${named(unknown, ', ')}`)
  }
  const values = { ...startValues(template, getTemplateDefaults(templateId), pluginName), ...given }
  const { valid, errors } = validateTemplateValues(templateId, values)
  if (!valid) return badValues(`has values that do not fit the template: ${named(errors, '; ')}`)
  const command = template.declaredCommand?.(values)
  const code = template.generate(values)
  return { ok: true, edit: { op, code, ...(command !== undefined && { command }) } }
}
