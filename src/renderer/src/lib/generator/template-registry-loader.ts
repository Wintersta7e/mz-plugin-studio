import type { TemplateRegistry } from './templates/index'

/**
The template registry, loaded on first use: a caller in the app's first screen names the templates
without loading all of them at start
*/
export async function loadTemplateRegistry(): Promise<TemplateRegistry> {
  return import('./templates/index')
}
