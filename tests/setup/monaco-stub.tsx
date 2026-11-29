// Monaco cannot load in jsdom. This module replaces `@monaco-editor/react` for the DOM projects:
// an editor is a textarea, and `beforeMount`/`onMount` receive a fake Monaco namespace and a fake
// editor whose members are recorded `vi.fn`s.
import { useEffect, useRef } from 'react'
import { vi, type Mock } from 'vitest'

/**
Every completion provider registered since the last reset, and whether it was disposed; every
editor mounted since the last reset, in mount order; whether an editor mounts at all, false for an
editor still loading.
*/
export const monacoStub: {
  providers: { language: string; disposed: boolean }[]
  editors: FakeEditor[]
  mounts: boolean
} = {
  providers: [],
  editors: [],
  mounts: true
}

export function resetMonacoStub(): void {
  monacoStub.providers = []
  monacoStub.editors = []
  monacoStub.mounts = true
}

interface Disposable {
  dispose: Mock<() => void>
}

export function createFakeMonaco() {
  return {
    languages: {
      registerCompletionItemProvider: vi.fn<(language: string) => Disposable>((language) => {
        const provider = { language, disposed: false }
        monacoStub.providers.push(provider)
        return {
          dispose: vi.fn<() => void>(() => {
            provider.disposed = true
          })
        }
      })
    }
  }
}

export type FakeMonaco = ReturnType<typeof createFakeMonaco>

interface Range {
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
}

interface Edit {
  range: Range
  text: string
}

interface Selection extends Range {
  isEmpty: () => boolean
}

interface EditorOptions {
  readOnly?: boolean
  fontSize?: number
}

/**
The 1-based line and column of `offset` in `text`, as Monaco counts them.
*/
function position(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset)
  const lineStart = before.lastIndexOf('\n') + 1
  return { line: before.split('\n').length, column: before.length - lineStart + 1 }
}

/**
The offset in `text` of a 1-based line and column.
*/
function offsetOf(text: string, line: number, column: number): number {
  let offset = 0
  const linesBefore = text.split('\n').slice(0, line - 1)
  for (const before of linesBefore) offset += before.length + 1
  return offset + column - 1
}

/**
`text` with each edit's line/column range replaced, every range read in `text` as given, as
Monaco applies a batch of edits.
*/
function applyRanges(text: string, edits: readonly Edit[]): string {
  const spans = edits
    .map(({ range, text: insert }) => ({
      start: offsetOf(text, range.startLineNumber, range.startColumn),
      end: offsetOf(text, range.endLineNumber, range.endColumn),
      insert
    }))
    .toSorted((a, b) => b.start - a.start)
  let edited = text
  for (const { start, end, insert } of spans) {
    edited = edited.slice(0, start) + insert + edited.slice(end)
  }
  return edited
}

export function createFakeEditor(
  read: () => string,
  write: (value: string) => void,
  selection: () => { start: number; end: number }
) {
  const lines = (): string[] => read().split('\n')
  const lineMaxColumn = (line: number): number => (lines().at(line - 1) ?? '').length + 1
  // Whether an edit went on the undo stack since the text was last set
  let isUndoable = false
  const model = {
    getValue: read,
    getLineCount: () => lines().length,
    getLineMaxColumn: lineMaxColumn,
    getFullModelRange: (): Range => {
      const count = lines().length
      return {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: count,
        endColumn: lineMaxColumn(count)
      }
    },
    // Edits the text without adding the edits to the undo stack
    applyEdits: vi.fn<(edits: Edit[]) => void>((edits) => {
      write(applyRanges(read(), edits))
    }),
    // Edits the text as one step of the undo stack
    pushEditOperations: vi.fn<(before: unknown, edits: Edit[]) => void>((_before, edits) => {
      write(applyRanges(read(), edits))
      isUndoable = true
    }),
    canUndo: (): boolean => isUndoable
  }
  return {
    getValue: vi.fn<() => string>(read),
    setValue: vi.fn<(value: string) => void>((value) => {
      write(value)
      isUndoable = false
    }),
    // Applies each edit's line/column range to the text, as Monaco does
    executeEdits: vi.fn<(source: string, edits: Edit[]) => boolean>((_source, edits) => {
      write(applyRanges(read(), edits))
      isUndoable = true
      return true
    }),
    pushUndoStop: vi.fn<() => boolean>(() => true),
    getModel: vi.fn<() => typeof model>(() => model),
    // The textarea's selection, as a Monaco range
    getSelection: vi.fn<() => Selection>(() => {
      const text = read()
      const { start, end } = selection()
      const from = position(text, start)
      const to = position(text, end)
      return {
        startLineNumber: from.line,
        startColumn: from.column,
        endLineNumber: to.line,
        endColumn: to.column,
        isEmpty: () => start === end
      }
    }),
    focus: vi.fn<() => void>(),
    updateOptions: vi.fn<(options: EditorOptions) => void>(),
    onDidChangeModelContent: vi.fn<() => Disposable>(() => ({ dispose: vi.fn<() => void>() }))
  }
}

export type FakeEditor = ReturnType<typeof createFakeEditor>

interface EditorProps {
  value?: string
  defaultValue?: string
  options?: EditorOptions
  beforeMount?: (monaco: FakeMonaco) => void
  onMount?: (editor: FakeEditor, monaco: FakeMonaco) => void
  onChange?: (value: string | undefined) => void
}

export function Editor({
  value,
  defaultValue = '',
  options,
  beforeMount,
  onMount,
  onChange
}: Readonly<EditorProps>) {
  // The textarea's own text is the model's, created from `value` or else `defaultValue`; the
  // editor writes it directly, as Monaco's model changes outside React
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // Monaco calls the mount callbacks once, with the props of the first render.
  const mountRef = useRef({ beforeMount, onMount, onChange })
  const editorRef = useRef<FakeEditor | null>(null)
  // Set while the wrapper writes a changed `value` itself, which it does not report as a change
  const isQuietRef = useRef(false)

  useEffect(() => {
    const { beforeMount, onMount, onChange } = mountRef.current
    const textarea = textareaRef.current
    if (textarea === null || !monacoStub.mounts) return
    const monaco = createFakeMonaco()
    beforeMount?.(monaco)
    const editor = createFakeEditor(
      () => textarea.value,
      (next) => {
        textarea.value = next
        if (!isQuietRef.current) onChange?.(next)
      },
      () => ({ start: textarea.selectionStart, end: textarea.selectionEnd })
    )
    editorRef.current = editor
    monacoStub.editors.push(editor)
    onMount?.(editor, monaco)
  }, [])

  // The wrapper writes a changed `value` into the mounted editor: a read-only editor's text is
  // set, another's is replaced by one undoable edit
  const valueRef = useRef(value)
  useEffect(() => {
    if (valueRef.current === value) return
    valueRef.current = value
    const editor = editorRef.current
    if (editor === null || value === undefined) return
    if (options?.readOnly === true) {
      editor.setValue(value)
    } else if (value !== editor.getValue()) {
      isQuietRef.current = true
      editor.executeEdits('', [{ range: editor.getModel().getFullModelRange(), text: value }])
      editor.pushUndoStop()
      isQuietRef.current = false
    }
  }, [value, options?.readOnly])

  // Monaco applies changed options to the mounted editor
  const optionsRef = useRef(options)
  useEffect(() => {
    if (optionsRef.current === options) return
    optionsRef.current = options
    if (options) editorRef.current?.updateOptions(options)
  }, [options])

  return (
    <textarea
      ref={textareaRef}
      data-testid="monaco-editor"
      readOnly={options?.readOnly}
      defaultValue={value ?? defaultValue}
      onChange={(event) => {
        onChange?.(event.target.value)
      }}
    />
  )
}

export function DiffEditor({
  original = '',
  modified = ''
}: Readonly<{ original?: string; modified?: string }>) {
  return (
    <>
      <textarea data-testid="monaco-diff-original" value={original} readOnly />
      <textarea data-testid="monaco-diff-modified" value={modified} readOnly />
    </>
  )
}
