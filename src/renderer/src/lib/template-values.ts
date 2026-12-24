import type { CodeTemplate } from './generator/templates'

/**
The values a template starts from: its defaults, and the plugin's own name in a field that asks for
it
*/
export function startValues(
  { fields }: Pick<CodeTemplate, 'fields'>,
  defaults: Record<string, unknown>,
  pluginName: string
): Record<string, unknown> {
  const isNamingPlugin = fields.some(({ id }) => id === 'pluginName')
  return { ...defaults, ...(isNamingPlugin && { pluginName }) }
}
