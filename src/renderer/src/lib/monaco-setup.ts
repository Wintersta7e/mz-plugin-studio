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
import { APP_SCHEME } from '../../../shared/app-origin'
import {
  DARK_EDITOR_THEME,
  darkEditorTheme,
  LIGHT_EDITOR_THEME,
  lightEditorTheme
} from './editor-theme'
import { PREVIEW_LANGUAGE_ID } from './preview-language'
import { admitWorkerFiles } from './trusted-types'

/**
The built page starts each worker from the worker's own file, as the classic script the build makes
of it; the dev server serves module workers. The form follows how the page loads, not the build's
mode, as the page's policy does. Each worker runs under the label it was started for, which names it
in a debugger and in the page's worker list.
*/
function startWorker(url: string, label: string): Worker {
  const isBuiltPage = location.protocol === `${APP_SCHEME}:`
  return new Worker(url, isBuiltPage ? { name: label } : { type: 'module', name: label })
}

// The page's Trusted Types admit a worker from these two files and from no other address
admitWorkerFiles([editorWorkerUrl, tsWorkerUrl])

globalThis.MonacoEnvironment = {
  getWorker(_workerId, label) {
    const isTypescript = label === 'typescript' || label === 'javascript'
    return startWorker(isTypescript ? tsWorkerUrl : editorWorkerUrl, label)
  },
  createTrustedTypesPolicy() {
    // Makes none. The editor core has its own policies by now; the language features load later and
    // ask for one more under a name already taken, for workers that `getWorker` starts instead. So
    // the page's content policy need not allow two policies of one name.
  }
}

// JavaScript's highlighting under a language no language feature registers for
monaco.languages.register({ id: PREVIEW_LANGUAGE_ID })
monaco.languages.onLanguage(PREVIEW_LANGUAGE_ID, () => {
  monaco.languages.setMonarchTokensProvider(PREVIEW_LANGUAGE_ID, language)
  monaco.languages.setLanguageConfiguration(PREVIEW_LANGUAGE_ID, conf)
})

monaco.editor.defineTheme(DARK_EDITOR_THEME, darkEditorTheme)
monaco.editor.defineTheme(LIGHT_EDITOR_THEME, lightEditorTheme)

loader.config({ monaco })
