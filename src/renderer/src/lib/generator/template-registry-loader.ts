import type { TemplateRegistry } from './templates'

/**
Every code template, for code outside the template dialog. They load when they are first asked for,
as the app starts without them.
*/
export const loadTemplateRegistry = async (): Promise<TemplateRegistry> => import('./templates')
