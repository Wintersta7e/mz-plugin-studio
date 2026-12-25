// The editor setup runs before the wrapper below can mount an editor
import '../../lib/monaco-setup'
import {
  use,
  useMemo,
  useCallback,
  useState,
  useRef,
  useEffect,
  useDeferredValue,
  type RefObject
} from 'react'
import { Editor } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import { editorTheme } from '../../lib/editor-theme'
import { previewHunks, toModelEdits } from '../../lib/preview-hunks'
import { useEditorOptions } from '../../lib/editor-options'
import { PREVIEW_LANGUAGE_ID } from '../../lib/preview-language'
import { Copy, Download, Check, FileCode2, GitCompare } from 'lucide-react'
import { Button } from '../ui/button'
import { HintWrapper } from '../ui/hint-wrapper'
import {
  usePluginStore,
  useProjectStore,
  useSettingsStore,
  useToastStore,
  useUIStore
} from '../../stores'
import { validatePlugin } from '../../lib/generator'
import {
  fileNameOf,
  generatePluginOutput,
  isImported,
  isRawMode,
  type PluginOutput
} from '../../lib/plugin-output'
import { didReloadFromProject } from '../../lib/raw-mode'
import { knownPathOf, savePlugin } from '../../lib/save-plugin'
import { ViewPresenceContext } from '../../lib/view-presence'
import { NOTICE_MS } from '../../stores/toast-store'
import { DiffView } from './DiffView'
import { ExportMenu } from './ExportMenu'
import { PreviewToggle } from './PreviewToggle'
import { cn, refusalReason, userMessage } from '../../lib/utilities'
import type { PluginBaseline, PluginDefinition } from '../../types/plugin'
import { reasonOf } from '../../../../shared/unknown-value'
import log from 'electron-log/renderer'

const RAW_UNAVAILABLE = 'Raw mode unavailable: plugin was not imported from a file'
const DIFF_UNAVAILABLE = 'Diff unavailable: no saved version to compare'
// The label of the kept copy: why it stands in for the saved file, and what to do about it
const keptCopyLabel = (reason: string): string =>
  `Compared with the copy this app last read or wrote, because ${reason}. Choose the file to compare with it instead.`
const DIFF_FILE_REFUSED = keptCopyLabel("the saved file can't be opened automatically")
const DIFF_FILE_UNKNOWN = keptCopyLabel("it doesn't know where the saved file is")
const DIFF_CHOOSE_FILE = "The saved file can't be opened automatically. Choose it to compare."
const DIFF_WITHOUT_ROOM =
  'The compare view is open, but this window has no room for the code preview. Close a side panel or make the window wider to see it.'
const JS_FILTERS = [{ name: 'JavaScript', extensions: ['js'] }]
const REMEDY =
  'Open its project and click Reload from project to restore it. Until then, raw mode cannot save it.'

/**
Whether main refused a read because the file is outside what the app may read on its own
*/
const isAccessDenied = (error: unknown): boolean => refusalReason(error) !== null

// A text that is set and not empty
const hasText = (text: string | null | undefined): boolean => (text ?? '') !== ''

// The baseline kept for a plugin, if any
const baselineOf = (
  baselineByPluginId: Readonly<Partial<Record<string, PluginBaseline>>>,
  id: string
): PluginBaseline | null => baselineByPluginId[id] ?? null

const plural = (count: number): string => (count === 1 ? '' : 's')

// An imported file longer than this many characters gets its preview once typing pauses: a
// file of about 370,000 characters measured about 22 ms of preview work per key, past the 16 ms
// a key may take, and the work grows with the file
const QUIET_PREVIEW_ABOVE = 200_000
// How long typing pauses before such a file's preview follows
const PREVIEW_QUIET_MS = 300

const isQuietPreview = (plugin: PluginDefinition): boolean =>
  (plugin.rawSource?.length ?? 0) > QUIET_PREVIEW_ABOVE

// The plugin the preview is made from: the open one, or for a very large imported file the one
// as it was when typing last paused. Another tab, or a file that just became that large, shows
// at once.
function useQuietPlugin(plugin: PluginDefinition): PluginDefinition {
  const [quiet, setQuiet] = useState(plugin)
  const isQuiet = isQuietPreview(plugin)
  useEffect(() => {
    if (!isQuiet) return
    const timer = setTimeout(() => {
      setQuiet(plugin)
    }, PREVIEW_QUIET_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [plugin, isQuiet])
  return isQuiet && quiet.id === plugin.id && isQuietPreview(quiet) ? quiet : plugin
}

// The open diff belongs to the plugin it was opened for; another plugin's tab shows none
interface OpenedDiff {
  pluginId: string
  original: string | null
  // What the code is compared with when that is not the saved file as it is now: the kept copy, a
  // chosen file or the text a save met on disk. A narrow preview shows both texts in one panel, so
  // the label names no side.
  label: string | null
  // The saved file is out of reach and no copy was kept: the diff area only offers Choose file
  isFileNeeded: boolean
}

type Validation = ReturnType<typeof validatePlugin>

// The inputs a generation of the preview was made from: raw mode and the baseline
interface PreviewInputs {
  isRawMode: boolean
  baseline: PluginBaseline | null
}

// The code a save would write, from the deferred plugin so keystrokes are not blocked, and the
// inputs it was generated from
function usePreviewOutput(
  deferredPlugin: PluginDefinition
): PreviewInputs & { output: PluginOutput } {
  // Derive raw mode from deferred plugin to keep code gen consistent (R3-02)
  const isDeferredRawMode = isRawMode(
    deferredPlugin,
    useUIStore((s) => s.rawModeByPluginId[deferredPlugin.id])
  )
  const deferredBaseline = usePluginStore((s) =>
    baselineOf(s.baselineByPluginId, deferredPlugin.id)
  )

  const output = useMemo((): PluginOutput => {
    try {
      return generatePluginOutput(deferredPlugin, isDeferredRawMode, deferredBaseline)
    } catch (error) {
      log.error('Code generation error:', error)
      return {
        ok: true,
        code: `// Code generation error: ${reasonOf(error)}`,
        parseError: null,
        engineResidual: []
      }
    }
  }, [deferredPlugin, isDeferredRawMode, deferredBaseline])
  return { output, isRawMode: isDeferredRawMode, baseline: deferredBaseline }
}

// What the validator finds in the plugin, and the generation's own answer on whether its code
// parses
function useValidation(deferredPlugin: PluginDefinition, output: PluginOutput): Validation {
  const parseError = output.ok ? output.parseError : null
  const validation = useMemo(() => {
    try {
      return validatePlugin(deferredPlugin)
    } catch (error) {
      log.error('Validation error:', error)
      return { valid: false, errors: [String(error)], warnings: [] }
    }
  }, [deferredPlugin])
  if (parseError === null) return validation
  const message = `The generated code is not valid JavaScript for RPG Maker MZ (${parseError}), so the game cannot run it.`
  return { ...validation, valid: false, errors: [...validation.errors, message] }
}

// True for a moment after the error or warning count changes
function useIsBadgeBouncing(errorCount: number, warningCount: number): boolean {
  const [isBouncing, setIsBouncing] = useState(false)
  const previousCountRef = useRef({ errors: 0, warnings: 0 })

  useEffect(() => {
    const previous = previousCountRef.current
    let timer: ReturnType<typeof setTimeout> | undefined
    if (errorCount !== previous.errors || warningCount !== previous.warnings) {
      setIsBouncing(true)
      timer = setTimeout(() => {
        setIsBouncing(false)
      }, 300)
    }
    previousCountRef.current = { errors: errorCount, warnings: warningCount }
    return () => {
      clearTimeout(timer)
    }
  }, [errorCount, warningCount])

  return isBouncing
}

// Copy puts freshly generated code on the clipboard and shows Copied! for a moment
function useCopyCode(): { isCopied: boolean; copy: () => Promise<void> } {
  const addToast = useToastStore((s) => s.addToast)
  const [isCopied, setIsCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Clean up copy timer on unmount
  useEffect(
    () => () => {
      clearTimeout(copyTimerRef.current)
    },
    []
  )

  const copy = useCallback(async () => {
    // Generate fresh code from immediate state, not deferred (R3-06)
    const { plugin: currentPlugin, baselineByPluginId } = usePluginStore.getState()
    const isCurrentRawMode = isRawMode(
      currentPlugin,
      useUIStore.getState().rawModeByPluginId[currentPlugin.id]
    )
    const fresh = generatePluginOutput(
      currentPlugin,
      isCurrentRawMode,
      baselineOf(baselineByPluginId, currentPlugin.id)
    )
    if (!fresh.ok) {
      addToast({ type: 'error', message: fresh.message })
      return
    }
    await navigator.clipboard.writeText(fresh.code)
    setIsCopied(true)
    addToast({ type: 'success', message: 'Code copied to clipboard' })
    clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => {
      setIsCopied(false)
    }, 2000)
  }, [addToast])

  return { isCopied, copy }
}

type ShowDiffWith = (pluginId: string, original: string | null, label: string | null) => void

// "Show Diff" in a question a save asks opens the diff of the plugin it asked about, against the
// text the question was about when it brings one. A preview that is fading out for another tab's
// leaves the request to the one that follows it. A preview the window has no room for says so, as
// the diff would otherwise open unseen
function useDiffRequest(
  previewRef: RefObject<HTMLElement | null>,
  pluginId: string,
  openDiff: () => Promise<void>,
  showDiffWith: ShowDiffWith
): void {
  const isDiffRequested = useUIStore((s) => s.diffRequestPluginId === pluginId)
  const isStaying = use(ViewPresenceContext)
  const addToast = useToastStore((s) => s.addToast)
  useEffect(() => {
    if (!isDiffRequested || !isStaying) return
    const { diffRequestLeft: left, clearDiffRequest } = useUIStore.getState()
    clearDiffRequest()
    // Opened from a task, as a click opens it: the effect only takes the request
    queueMicrotask(() => {
      if (left === null) void openDiff()
      else showDiffWith(pluginId, left.text, left.label)
      if (previewRef.current?.checkVisibility() === false) {
        addToast({ type: 'info', message: DIFF_WITHOUT_ROOM, duration: NOTICE_MS })
      }
    })
  }, [isDiffRequested, isStaying, openDiff, showDiffWith, pluginId, previewRef, addToast])
}

// The diff of the active plugin against its saved file, or the copy kept of it
function usePreviewDiff(
  previewRef: RefObject<HTMLElement | null>,
  plugin: PluginDefinition,
  savedPath: string | null
) {
  const addToast = useToastStore((s) => s.addToast)
  const [openedDiff, setOpenedDiff] = useState<OpenedDiff | null>(null)
  const diff = openedDiff?.pluginId === plugin.id ? openedDiff : null

  const showDiffWith = useCallback<ShowDiffWith>((pluginId, original, label) => {
    setOpenedDiff({ pluginId, original, label, isFileNeeded: original === null })
  }, [])

  const openDiff = useCallback(async () => {
    const pluginId = plugin.id
    // The file it was saved to, or opened from and not saved since
    const filePath = knownPathOf(pluginId) ?? savedPath
    // Compare with the saved file; when main may not read it on its own, with the kept copy
    if (filePath !== null && filePath !== '') {
      try {
        showDiffWith(pluginId, await globalThis.api.plugin.readByPath(filePath), null)
        return
      } catch (error) {
        if (!isAccessDenied(error)) {
          log.error('Failed to load on-disk version:', error)
          addToast({
            type: 'error',
            message: `Could not compare with the saved file: ${userMessage(error)}`,
            duration: NOTICE_MS
          })
          return
        }
        log.warn(`Diff: the saved file can't be opened automatically: ${userMessage(error)}`)
      }
    }
    if (plugin.rawSource !== undefined && plugin.rawSource !== '') {
      showDiffWith(
        pluginId,
        plugin.rawSource,
        hasText(filePath) ? DIFF_FILE_REFUSED : DIFF_FILE_UNKNOWN
      )
    } else if (hasText(filePath)) {
      showDiffWith(pluginId, null, null)
    } else {
      setOpenedDiff({ pluginId, original: null, label: null, isFileNeeded: false })
    }
  }, [savedPath, plugin.id, plugin.rawSource, addToast, showDiffWith])

  const chooseDiffFile = useCallback(async () => {
    const pluginId = plugin.id
    try {
      const chosen = await globalThis.api.dialog.openFile({ filters: JS_FILTERS })
      if (chosen === null || chosen === '') return
      showDiffWith(
        pluginId,
        await globalThis.api.plugin.readByPath(chosen),
        `Compared with ${fileNameOf(chosen)}, the file you chose`
      )
    } catch (error) {
      log.warn(`Diff: couldn't open the chosen file: ${userMessage(error)}`)
      addToast({
        type: 'error',
        message: `Couldn't open the chosen file: ${userMessage(error)}`,
        duration: NOTICE_MS
      })
    }
  }, [plugin.id, addToast, showDiffWith])

  const isShowingDiff = diff !== null
  const toggleDiff = useCallback(async () => {
    if (isShowingDiff) {
      setOpenedDiff(null)
      return
    }
    await openDiff()
  }, [isShowingDiff, openDiff])

  useDiffRequest(previewRef, plugin.id, openDiff, showDiffWith)

  return { diff, toggleDiff, chooseDiffFile }
}

// The error and warning counts; a click shows or hides their lists
function ValidationBadges({
  validation,
  isBouncing,
  isShowingValidation,
  setIsShowingValidation
}: Readonly<{
  validation: Validation
  isBouncing: boolean
  isShowingValidation: boolean
  setIsShowingValidation: (isShowing: boolean) => void
}>) {
  const errorCount = validation.errors.length
  const warningCount = validation.warnings.length
  if (warningCount === 0 && validation.valid) return null
  return (
    <button
      type="button"
      className="mt-1 flex flex-wrap items-center gap-2 text-sm"
      onClick={() => {
        setIsShowingValidation(!isShowingValidation)
      }}
    >
      {!validation.valid && (
        <span
          className={cn(
            'whitespace-nowrap text-destructive-text',
            isBouncing && errorCount > 0 && 'animate-badge-bounce'
          )}
        >
          {errorCount} error{plural(errorCount)}
        </span>
      )}
      {warningCount > 0 && (
        <span
          className={cn(
            'whitespace-nowrap text-warning-text',
            isBouncing && 'animate-badge-bounce'
          )}
        >
          {warningCount} warning{plural(warningCount)}
        </span>
      )}
      <span className="text-muted-foreground">{isShowingValidation ? '▲' : '▼'}</span>
    </button>
  )
}

// Each message keyed by its text and how often it came before, so a repeat keeps a key of its own
function keyedMessages(messages: readonly string[]): { key: string; message: string }[] {
  const seen = new Map<string, number>()
  return messages.map((message) => {
    const count = seen.get(message) ?? 0
    seen.set(message, count + 1)
    return { key: `${message}#${String(count)}`, message }
  })
}

function ValidationLists({ validation }: Readonly<{ validation: Validation }>) {
  return (
    <>
      {!validation.valid && (
        <div className="border-b border-border bg-destructive/10 p-3">
          <ul className="space-y-1 text-sm text-destructive-text">
            {keyedMessages(validation.errors).map(({ key, message }) => (
              <li key={key}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      {validation.warnings.length > 0 && (
        <div className="border-b border-border bg-yellow-500/10 p-3">
          <ul className="space-y-1 text-sm text-warning-text">
            {keyedMessages(validation.warnings).map(({ key, message }) => (
              <li key={key}>{message}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

// Why the code cannot be shown as raw mode would save it, if it cannot
function bannerText(output: PluginOutput, deferredPlugin: PluginDefinition): string | null {
  if (output.ok) return null
  if (output.refusal !== 'source-missing') return output.message
  const file = String(deferredPlugin.importedFrom)
  return hasText(deferredPlugin.rawSource)
    ? `The app's copy of ${file} as it was last read is missing, so raw mode cannot tell what changed. ${REMEDY}`
    : `This plugin's file text (${file}) is not loaded — plugins opened in an older version of the app did not keep it. ${REMEDY}`
}

function SourceBanner({
  banner,
  isSourceMissing,
  pluginId
}: Readonly<{ banner: string; isSourceMissing: boolean; pluginId: string }>) {
  const project = useProjectStore((s) => s.project)
  const reloadHint = project ? undefined : 'Open the project first.'
  return (
    <div
      role={isSourceMissing ? 'status' : 'alert'}
      className={cn(
        'flex items-center gap-3 border-b border-border p-3 text-sm',
        isSourceMissing
          ? 'bg-yellow-500/10 text-warning-text'
          : 'bg-destructive/10 text-destructive-text'
      )}
    >
      <span className="flex-1">{banner}</span>
      {isSourceMissing && (
        <HintWrapper hint={reloadHint}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void didReloadFromProject(pluginId)
            }}
            disabled={!project}
            data-testid="source-missing-reload"
            title={reloadHint}
          >
            Reload from project
          </Button>
        </HintWrapper>
      )}
    </div>
  )
}

function ChooseFileButton({ chooseDiffFile }: Readonly<{ chooseDiffFile: () => Promise<void> }>) {
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        void chooseDiffFile()
      }}
    >
      Choose file
    </Button>
  )
}

function ChooseDiffFile({ chooseDiffFile }: Readonly<{ chooseDiffFile: () => Promise<void> }>) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
      <p>{DIFF_CHOOSE_FILE}</p>
      <ChooseFileButton chooseDiffFile={chooseDiffFile} />
    </div>
  )
}

// The generated code in a read-only editor. A new generation reaches the editor's text as edits
// of the lines that changed, kept out of its undo history; a raw mode switch, a new baseline or
// a change too long to diff replaces the whole text in one edit.
function PreviewEditor({ code, isRawMode, baseline }: Readonly<PreviewInputs & { code: string }>) {
  const theme = useSettingsStore((s) => s.theme)
  const previewOptions = useEditorOptions(true)
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)
  // What the editor's text was last made from; null until the editor mounts
  const appliedRef = useRef<(PreviewInputs & { code: string }) | null>(null)
  const latestRef = useRef({ code, isRawMode, baseline })

  const apply = useCallback(() => {
    const model = editorRef.current?.getModel() ?? null
    const applied = appliedRef.current
    if (model === null || applied === null) return
    const latest = latestRef.current
    appliedRef.current = latest
    if (latest.code === applied.code) return
    const isSameInputs =
      latest.isRawMode === applied.isRawMode && latest.baseline === applied.baseline
    const hunks = isSameInputs ? previewHunks(applied.code, latest.code) : undefined
    const lineCount = model.getLineCount()
    model.applyEdits(
      hunks === undefined
        ? [{ range: model.getFullModelRange(), text: latest.code }]
        : toModelEdits(hunks, lineCount, model.getLineMaxColumn(lineCount))
    )
  }, [])

  useEffect(() => {
    latestRef.current = { code, isRawMode, baseline }
    apply()
  }, [code, isRawMode, baseline, apply])

  // The editor's text is the code it was created with, which a later generation may have passed
  const handleMount = useCallback(
    (mounted: editor.IStandaloneCodeEditor) => {
      editorRef.current = mounted
      appliedRef.current = { ...latestRef.current, code: mounted.getModel()?.getValue() ?? '' }
      apply()
    },
    [apply]
  )

  return (
    <Editor
      height="100%"
      language={PREVIEW_LANGUAGE_ID}
      defaultValue={code}
      onMount={handleMount}
      theme={editorTheme(theme)}
      options={previewOptions}
    />
  )
}

// The diff when one is open, else the generated code
function PreviewBody({
  diff,
  code,
  isRawMode,
  baseline,
  chooseDiffFile
}: Readonly<
  PreviewInputs & { diff: OpenedDiff | null; code: string; chooseDiffFile: () => Promise<void> }
>) {
  if (diff !== null && diff.original !== null) {
    if (diff.label === null) return <DiffView original={diff.original} modified={code} />
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-3 border-b border-border px-4 py-1 text-xs text-muted-foreground">
          <p className="min-w-0 flex-1 wrap-anywhere">{diff.label}</p>
          <ChooseFileButton chooseDiffFile={chooseDiffFile} />
        </div>
        <div className="min-h-0 flex-1">
          <DiffView original={diff.original} modified={code} />
        </div>
      </div>
    )
  }
  return diff?.isFileNeeded === true ? (
    <ChooseDiffFile chooseDiffFile={chooseDiffFile} />
  ) : (
    <PreviewEditor code={code} isRawMode={isRawMode} baseline={baseline} />
  )
}

function rawModeTitle(isImportedPlugin: boolean, isPreviewRawMode: boolean): string {
  if (!isImportedPlugin) return RAW_UNAVAILABLE
  return isPreviewRawMode
    ? "Raw mode ON: the file's own code and unchanged blocks are kept"
    : 'Raw mode OFF: the whole plugin is regenerated from the editor'
}

function CopyButton() {
  const { isCopied, copy } = useCopyCode()
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        void copy()
      }}
    >
      {isCopied ? (
        <>
          <Check className="mr-1 h-4 w-4" />
          Copied!
        </>
      ) : (
        <>
          <Copy className="mr-1 h-4 w-4" />
          Copy
        </>
      )}
    </Button>
  )
}

// Raw, Diff, Copy, Export, the other formats and Hide
function PreviewToolbar({
  plugin,
  isShowingDiff,
  toggleDiff
}: Readonly<{
  plugin: PluginDefinition
  isShowingDiff: boolean
  toggleDiff: () => Promise<void>
}>) {
  const savedPath = usePluginStore((s) => s.savedPath)
  const isPreviewRawMode = isRawMode(
    plugin,
    useUIStore((s) => s.rawModeByPluginId[plugin.id])
  )
  const setRawModeForPlugin = useUIStore((s) => s.setRawModeForPlugin)

  const isImportedPlugin = isImported(plugin)
  // An open diff can always be closed: a save can open one for a plugin with no saved version
  const isDiffAvailable = isShowingDiff || hasText(savedPath) || hasText(plugin.rawSource)

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <HintWrapper hint={isImportedPlugin ? undefined : RAW_UNAVAILABLE}>
        <Button
          variant={isPreviewRawMode ? 'default' : 'outline'}
          size="sm"
          onClick={() => {
            setRawModeForPlugin(plugin.id, !isPreviewRawMode)
          }}
          disabled={!isImportedPlugin}
          title={rawModeTitle(isImportedPlugin, isPreviewRawMode)}
        >
          <FileCode2 className="mr-1 h-4 w-4" />
          {isPreviewRawMode ? 'Raw ON' : 'Raw'}
        </Button>
      </HintWrapper>

      <HintWrapper hint={isDiffAvailable ? undefined : DIFF_UNAVAILABLE}>
        <Button
          variant={isShowingDiff ? 'default' : 'outline'}
          size="sm"
          onClick={() => {
            void toggleDiff()
          }}
          disabled={!isDiffAvailable}
          title={isDiffAvailable ? 'Compare generated output with saved file' : DIFF_UNAVAILABLE}
        >
          <GitCompare className="mr-1 h-4 w-4" />
          Diff
        </Button>
      </HintWrapper>

      <CopyButton />

      <Button
        size="sm"
        onClick={() => {
          // Generate from immediate state (not deferred) to avoid saving stale code
          void savePlugin(usePluginStore.getState().plugin.id, 'export')
        }}
        data-testid="export-plugin"
      >
        <Download className="mr-1 h-4 w-4" />
        Export
      </Button>

      <ExportMenu plugin={plugin} />

      <PreviewToggle />
    </div>
  )
}

export function CodePreview() {
  const plugin = usePluginStore((s) => s.plugin)
  const savedPath = usePluginStore((s) => s.savedPath)
  const [isShowingValidation, setIsShowingValidation] = useState(false)
  const previewRef = useRef<HTMLDivElement>(null)
  const { diff, toggleDiff, chooseDiffFile } = usePreviewDiff(previewRef, plugin, savedPath)

  // Defer expensive computations so keystrokes aren't blocked by code gen + validation
  const deferredPlugin = useDeferredValue(useQuietPlugin(plugin))
  const { output, isRawMode: isOutputRawMode, baseline } = usePreviewOutput(deferredPlugin)
  const validation = useValidation(deferredPlugin, output)
  const isBouncing = useIsBadgeBouncing(validation.errors.length, validation.warnings.length)

  // The diff shows the code a save would write
  const code = output.ok ? output.code : ''
  const isSourceMissing = !output.ok && output.refusal === 'source-missing'
  const banner = bannerText(output, deferredPlugin)

  return (
    <div ref={previewRef} className="flex h-full flex-col" data-testid="code-preview">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border p-4">
        <div className="shrink-0">
          <h2 className="whitespace-nowrap text-lg font-semibold">Generated Code</h2>
          <ValidationBadges
            validation={validation}
            isBouncing={isBouncing}
            isShowingValidation={isShowingValidation}
            setIsShowingValidation={setIsShowingValidation}
          />
        </div>
        <PreviewToolbar plugin={plugin} isShowingDiff={diff !== null} toggleDiff={toggleDiff} />
      </div>

      {/* Validation errors & warnings (collapsible) */}
      {isShowingValidation && <ValidationLists validation={validation} />}

      {banner !== null && (
        <SourceBanner
          banner={banner}
          isSourceMissing={isSourceMissing}
          pluginId={deferredPlugin.id}
        />
      )}

      <div className="flex-1">
        <PreviewBody
          diff={diff}
          code={code}
          isRawMode={isOutputRawMode}
          baseline={baseline}
          chooseDiffFile={chooseDiffFile}
        />
      </div>
    </div>
  )
}
