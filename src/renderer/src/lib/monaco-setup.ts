// The code editor ships inside the app: the editor core, its features, JavaScript highlighting and
// the preview's own highlighting-only language, handed to the React wrapper so it never downloads
// a copy. The JavaScript and TypeScript language features load with the Code tab's editor.
import * as monaco from 'monaco-editor/editor'
import 'monaco-editor/features/register.all'
import 'monaco-editor/languages/definitions/javascript/register'
import { conf, language } from 'monaco-editor/languages/definitions/javascript/javascript'
import editorWorkerUrl from 'monaco-editor/editor/editor.worker?worker&url'
import tsWorkerUrl from 'monaco-editor/languages/features/typescript/ts.worker?worker&url'
import { loader } from '@monaco-editor/react'
import { DARK_EDITOR_THEME, darkEditorTheme } from './editor-theme'
import { PREVIEW_LANGUAGE_ID } from './preview-language'

/**
A page loaded from disk starts each worker from a blob that loads the worker's file, so the worker
runs under that page's policy, which admits blob workers only. The policy is chosen by how the page
loads, not by the build's mode, so the worker form follows the same fact: the dev server serves
module workers. Each worker runs under the label it was started for, which names it in a debugger
and in the page's worker list.
*/
function startWorker(url: string, label: string): Worker {
  if (location.protocol !== 'file:') return new Worker(url, { type: 'module', name: label })
  const source = `importScripts(${JSON.stringify(new URL(url, location.href).href)});`
  return new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })), {
    name: label
  })
}

globalThis.MonacoEnvironment = {
  getWorker(_workerId, label) {
    const isTypescript = label === 'typescript' || label === 'javascript'
    return startWorker(isTypescript ? tsWorkerUrl : editorWorkerUrl, label)
  }
}

// JavaScript's highlighting under a language no language feature registers for
monaco.languages.register({ id: PREVIEW_LANGUAGE_ID })
monaco.languages.onLanguage(PREVIEW_LANGUAGE_ID, () => {
  monaco.languages.setMonarchTokensProvider(PREVIEW_LANGUAGE_ID, language)
  monaco.languages.setLanguageConfiguration(PREVIEW_LANGUAGE_ID, conf)
})

monaco.editor.defineTheme(DARK_EDITOR_THEME, darkEditorTheme)

loader.config({ monaco })
