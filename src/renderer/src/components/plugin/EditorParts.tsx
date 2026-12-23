import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type createRef,
  type CSSProperties,
  type FocusEvent,
  type ReactNode,
  type RefCallback
} from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  defaultRangeExtractor,
  elementScroll,
  observeElementOffset,
  observeElementRect,
  Virtualizer,
  type Range,
  type VirtualizerOptions
} from '@tanstack/virtual-core'
import { Trash2, GripVertical, ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Switch } from '../ui/switch'
import type { ParamType, PluginParameter } from '../../types/plugin'
import { cn } from '../../lib/utilities'
import { defaultText, toLimit } from './param-types'
import { LIST_OVERSCAN, PINNED_ROWS_MAX, VIRTUALIZE_ABOVE } from '../../lib/list-window'

type ExpandableCardProps = Readonly<{
  // The name the card shows and its expand control is announced by
  name: string
  // The count beside the name, e.g. "(2 args)"
  summary: string
  expanded: boolean
  onToggle: () => void
  onDelete: () => void
  children: ReactNode
  // The card as a row of a list (`rowElementProps`)
  row?: ReturnType<typeof rowElementProps>
}>

/**
A command or struct card: a header that opens and closes it, and its content while open
*/
export function ExpandableCard({
  name,
  summary,
  expanded,
  onToggle,
  onDelete,
  children,
  row
}: ExpandableCardProps) {
  return (
    <div className="rounded-lg border border-border bg-card" {...row}>
      {/* Header: the expand button's ::after covers the whole row, so a click anywhere on it
          toggles the card; the delete button sits above that layer */}
      <div className="relative flex cursor-pointer items-center gap-2 p-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={name}
          onClick={onToggle}
          className="flex flex-1 items-center gap-2 text-left after:absolute after:inset-0"
        >
          <GripVertical className="h-4 w-4 text-muted-foreground" />
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          )}
          <span className="flex-1">
            <span className="font-medium">{name}</span>
            <span className="ml-2 text-sm text-muted-foreground">{summary}</span>
          </span>
        </button>
        <Button
          variant="ghost"
          size="icon"
          className="relative z-10 h-8 w-8 text-destructive hover:text-destructive"
          onClick={(event) => {
            event.stopPropagation()
            onDelete()
          }}
          aria-label={`Delete ${name}`}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {/* Expanded content */}
      <ExpandingContent expanded={expanded}>{children}</ExpandingContent>
    </div>
  )
}

/**
The content of a card while it is open, growing in when it opens and out when it closes
*/
export function ExpandingContent({
  expanded,
  children
}: Readonly<{ expanded: boolean; children: ReactNode }>) {
  return (
    <AnimatePresence initial={false}>
      {expanded && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 500, damping: 35 }}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export type FieldProps = Readonly<{
  param: PluginParameter
  onUpdate: (updates: Partial<PluginParameter>) => void
}>

/**
The edit and remove callbacks of a field row inside a command or struct, bound to the owner's and
the field's ids. Their identity holds while the ids and store actions do, so a memoized row whose
field is unchanged skips the render an edit of another field causes.
*/
export function useFieldCallbacks(
  ownerId: string,
  fieldId: string,
  update: (ownerId: string, fieldId: string, updates: Partial<PluginParameter>) => void,
  remove: (ownerId: string, fieldId: string) => void
): Readonly<{ onUpdate: FieldProps['onUpdate']; onRemove: () => void }> {
  const onUpdate = useCallback(
    (updates: Partial<PluginParameter>) => {
      update(ownerId, fieldId, updates)
    },
    [ownerId, fieldId, update]
  )
  const onRemove = useCallback(() => {
    remove(ownerId, fieldId)
  }, [ownerId, fieldId, remove])
  return { onUpdate, onRemove }
}

type FieldRowHeaderProps = FieldProps &
  Readonly<{
    types: readonly Readonly<{ value: ParamType; label: string }>[]
    namePlaceholder: string
    expanded: boolean
    onToggle: () => void
    onRemove: () => void
  }>

/**
A command argument's or struct field's row: open toggle, name, type and remove button
*/
export function FieldRowHeader({
  param,
  onUpdate,
  types,
  namePlaceholder,
  expanded,
  onToggle,
  onRemove
}: FieldRowHeaderProps) {
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-label={param.name ? `Details of ${param.name}` : 'Details'}
      >
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
      </Button>

      <Input
        value={param.name}
        onChange={(event) => {
          onUpdate({ name: event.target.value })
        }}
        placeholder={namePlaceholder}
        className="h-8 flex-1"
      />

      <Select
        value={param.type}
        onValueChange={(value: ParamType) => {
          onUpdate({ type: value })
        }}
      >
        <SelectTrigger className="h-8 w-32" aria-label="Type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {types.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6 text-destructive"
        onClick={onRemove}
        aria-label={param.name ? `Remove ${param.name}` : 'Remove'}
      >
        <Trash2 className="h-3 w-3" />
      </Button>
    </div>
  )
}

/**
The default value control of a parameter, command argument or struct field: a switch for a
boolean. Compact (the default) sizes it for an argument or field row; a parameter card's is full size
*/
export function FieldDefaultInput({
  param,
  onUpdate,
  id,
  compact = true
}: FieldProps & Readonly<{ id: string; compact?: boolean }>) {
  if (param.type === 'boolean') {
    return (
      <div className={compact ? 'flex items-center h-8' : 'flex items-center h-10'}>
        <Switch
          id={id}
          checked={param.default === true || param.default === 'true'}
          onCheckedChange={(checked) => {
            onUpdate({ default: checked })
          }}
        />
      </div>
    )
  }
  return (
    <Input
      id={id}
      value={defaultText(param.default)}
      onChange={(event) => {
        const value = param.type === 'number' ? Number(event.target.value) : event.target.value
        onUpdate({ default: value })
      }}
      type={param.type === 'number' ? 'number' : 'text'}
      placeholder={compact ? 'Default' : 'Default value'}
      className={compact ? 'h-8' : undefined}
    />
  )
}

type LimitInputProps = Readonly<{
  label: string
  value: number | undefined
  placeholder: string
  onChange: (text: string) => void
  className?: string | undefined
  min?: number
}>

/**
A small labelled number input for a min, max or decimals limit
*/
function LimitInput({
  label,
  value,
  placeholder,
  onChange,
  className = 'space-y-1',
  min
}: LimitInputProps) {
  return (
    <div className={className}>
      <Label className="text-xs">{label}</Label>
      <Input
        type="number"
        value={value ?? ''}
        onChange={(event) => {
          onChange(event.target.value)
        }}
        placeholder={placeholder}
        min={min}
        className="h-8"
      />
    </div>
  )
}

/**
The min, max and decimals inputs of a number argument or struct field
*/
export function NumberLimitInputs({
  param,
  onUpdate,
  decimalsClassName
}: FieldProps & Readonly<{ decimalsClassName?: string }>) {
  return (
    <>
      <LimitInput
        label="Min"
        value={param.min}
        placeholder="No min"
        onChange={(text) => {
          onUpdate({ min: toLimit(text) })
        }}
      />
      <LimitInput
        label="Max"
        value={param.max}
        placeholder="No max"
        onChange={(text) => {
          onUpdate({ max: toLimit(text) })
        }}
      />
      <LimitInput
        label="Decimals"
        value={param.decimals}
        placeholder="0"
        min={0}
        className={decimalsClassName}
        onChange={(text) => {
          onUpdate({ decimals: toLimit(text) })
        }}
      />
    </>
  )
}

/**
A labelled text field in the details of a command argument or struct field
*/
export function FieldTextInput({
  label,
  value,
  placeholder,
  className,
  onChange
}: Readonly<{
  label: string
  value: string
  placeholder: string
  className?: string
  onChange: (value: string) => void
}>) {
  const id = useId()
  return (
    <div className={cn('space-y-1', className)}>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
        placeholder={placeholder}
        className="h-8"
      />
    </div>
  )
}

/**
A windowed list's row height before it is measured, and the space between two rows
*/
export type RowSizes = Readonly<{ estimate: number; gap: number }>

/**
What a windowed list renders from: the rows in view (none before the viewport is laid out), each
row's offset from the top of the list by position, and the height of the whole list. A new object
only when one of them changes
*/
interface WindowSnapshot {
  readonly range: { readonly startIndex: number; readonly endIndex: number } | undefined
  readonly starts: readonly number[]
  readonly totalSize: number
}

const NO_WINDOW: WindowSnapshot = { range: undefined, starts: [], totalSize: 0 }

const isSameWindow = (a: WindowSnapshot, b: WindowSnapshot): boolean =>
  a.totalSize === b.totalSize &&
  a.range?.startIndex === b.range?.startIndex &&
  a.range?.endIndex === b.range?.endIndex &&
  a.starts.length === b.starts.length &&
  a.starts.every((start, index) => start === b.starts[index])

// Whether the virtualizer takes the row's size now: it is on and knows the row's position
const canMeasure = (
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement> | undefined,
  node: HTMLDivElement
): virtualizer is Virtualizer<HTMLDivElement, HTMLDivElement> => {
  if (virtualizer?.options.enabled !== true) return false
  const index = virtualizer.indexFromElement(node)
  return index >= 0 && index < virtualizer.options.count
}

/**
The virtualizer of a windowed list, kept out of render: it measures and follows the scroll, and
each change it makes reaches the list as a new plain snapshot read through `getSnapshot`. Its
methods return new values without changing identity, so render reading them directly could
show stale rows. It is created by the first update, the first point that names the viewport
*/
function createListWindow({ estimate, gap }: RowSizes) {
  type ListOptions = Pick<
    VirtualizerOptions<HTMLDivElement, HTMLDivElement>,
    'count' | 'enabled' | 'getScrollElement' | 'getItemKey' | 'scrollMargin'
  >
  let virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement> | undefined
  let snapshot = NO_WINDOW
  const listeners = new Set<() => void>()
  // A row mounts, and React calls its ref, before the layout effect that hands the virtualizer the
  // list: before it exists, while it is off, or before it knows a longer list. It would drop such a
  // row and never watch its size, and React does not call a stable ref again, so the row's size
  // changes (an opened card) would never move the rows below. The next update measures it
  const unmeasured = new Set<HTMLDivElement>()
  const refresh = (virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>): void => {
    let next = NO_WINDOW
    if (virtualizer.options.enabled) {
      const range = virtualizer.calculateRange()
      const { scrollMargin } = virtualizer.options
      next = {
        range:
          range === null ? undefined : { startIndex: range.startIndex, endIndex: range.endIndex },
        starts: virtualizer.measurementsCache.map((item) => item.start - scrollMargin),
        totalSize: virtualizer.getTotalSize()
      }
    }
    if (isSameWindow(snapshot, next)) return
    snapshot = next
    for (const listener of listeners) listener()
  }
  const fixed = {
    estimateSize: () => estimate,
    gap,
    overscan: LIST_OVERSCAN,
    scrollToFn: elementScroll,
    observeElementRect,
    observeElementOffset,
    onChange: refresh
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    // `_didMount` hands back the teardown that stops the scroll and size observers
    unmount: () => {
      virtualizer?._didMount()()
    },
    update: (options: ListOptions) => {
      if (virtualizer === undefined) {
        virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>({ ...fixed, ...options })
      } else {
        virtualizer.setOptions({ ...fixed, ...options })
      }
      virtualizer._willUpdate()
      // Measured only once `refresh` has laid out every row: before that the virtualizer drops a size
      refresh(virtualizer)
      for (const node of unmeasured) if (node.isConnected) virtualizer.measureElement(node)
      unmeasured.clear()
    },
    measureRef: ((node) => {
      if (node !== null && !canMeasure(virtualizer, node)) {
        unmeasured.add(node)
        return
      }
      virtualizer?.measureElement(node)
    }) satisfies RefCallback<HTMLDivElement>,
    reveal: (index: number) => {
      if (index !== -1 && virtualizer?.options.enabled === true) virtualizer.scrollToIndex(index)
    }
  }
}

const byNumber = (a: number, b: number): number => a - b

/**
The indexes to mount: those in view and `LIST_OVERSCAN` on each side, with the pinned ones
*/
const windowIndexes = (range: Range, pinned: readonly number[]): number[] =>
  [...new Set([...defaultRangeExtractor(range), ...pinned])].toSorted(byNumber)

// A ref to a `div`, as React makes one
type DivRef = ReturnType<typeof createRef<HTMLDivElement>>

/**
Where a list starts inside the content its viewport scrolls, for a list below other content
*/
const listStart = (list: HTMLElement | undefined, viewport: HTMLElement | undefined): number =>
  list === undefined || viewport === undefined
    ? 0
    : list.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop

/**
Above `VIRTUALIZE_ABOVE` items, the rows to mount: those in the viewport and `LIST_OVERSCAN` on
each side, and the pinned rows (the first `PINNED_ROWS_MAX` of `pinnedIds`) wherever they sit, so
an open card and the focus survive a scroll. `listRef` tells where a list below other content
starts. `reveal` scrolls a row into the viewport. At or below the threshold nothing is windowed.
*/
export function useListWindow(
  items: readonly Readonly<{ id: string }>[],
  viewportRef: DivRef,
  pinnedIds: readonly (string | undefined)[],
  sizes: RowSizes,
  listRef?: DivRef
) {
  const isWindowed = items.length > VIRTUALIZE_ABOVE
  const [listWindow] = useState(() => createListWindow(sizes))
  const snapshot = useSyncExternalStore(listWindow.subscribe, listWindow.getSnapshot)
  useLayoutEffect(() => listWindow.unmount, [listWindow])
  const update = useCallback(() => {
    listWindow.update({
      count: items.length,
      enabled: isWindowed,
      getScrollElement: () => viewportRef.current,
      getItemKey: (index) => items[index]?.id ?? index,
      scrollMargin: listStart(listRef?.current ?? undefined, viewportRef.current ?? undefined)
    })
  }, [listWindow, items, isWindowed, viewportRef, listRef])
  useLayoutEffect(update, [update])
  // The viewport encloses the list, so React sets its ref only after the list's layout effects:
  // a list that mounts long finds no viewport above, and without one the virtualizer neither
  // follows the scroll nor watches a row's size (an opened card would overlap the rows below).
  // Passive effects run once every ref of the commit is set
  useEffect(update, [update])
  const { measureRef, reveal } = listWindow
  if (!isWindowed) return { rows: [], totalSize: 0, measureRef, reveal }
  const pinnedSet = new Set(
    pinnedIds.filter((id) => typeof id === 'string').slice(0, PINNED_ROWS_MAX)
  )
  const pinned: number[] = []
  for (const [index, item] of items.entries()) if (pinnedSet.has(item.id)) pinned.push(index)
  // A viewport not laid out yet (or hidden) gives no range: the rows at the top of the list and
  // the pinned ones mount, as they would with the list scrolled to its start
  const inView = snapshot.range ?? { startIndex: 0, endIndex: 0 }
  const rows = windowIndexes(
    { ...inView, overscan: LIST_OVERSCAN, count: items.length },
    pinned
  ).map((index) => ({
    index,
    // Until the virtualizer has seen a new order or length, a row sits where its estimate puts it
    start: snapshot.starts[index] ?? index * (sizes.estimate + sizes.gap)
  }))
  return { rows, totalSize: snapshot.totalSize, measureRef, reveal }
}

/**
The row of a windowed list that holds focus, so it stays mounted, and the callback a row calls
when focus enters (true) or leaves (false) it
*/
export function useFocusedRow() {
  const [focusedId, setFocusedId] = useState<string>()
  const focusRow = useCallback((id: string, isFocused: boolean) => {
    setFocusedId(isFocused ? id : (previous) => (previous === id ? undefined : previous))
  }, [])
  return { focusedId, focusRow }
}

/**
What a row of a list is told; every field but `focusRow` is unset in a list at or below the
threshold
*/
export interface WindowedRowProps {
  /**
  In a windowed list: the row's place in the whole list, from 1
  */
  position?: number | undefined
  /**
  In a windowed list: how many rows the whole list holds
  */
  setSize?: number | undefined
  /**
  In a windowed list: the row's distance from the top of the list, in px
  */
  offset?: number | undefined
  /**
  In a windowed list: measures the row's height once mounted
  */
  measureRef?: RefCallback<HTMLDivElement> | undefined
  /**
  Told when focus enters (true) or leaves (false) the row, in a short list too: a list that
  grows past the threshold keeps the row holding focus mounted
  */
  focusRow?: ((id: string, isFocused: boolean) => void) | undefined
}

/**
The attributes of a row's outer element. In every list it reports focus entering the row and
leaving it for an element outside; in a windowed list it is also the list item, sits at its
offset and tells its place in the whole list. Being the row's own element, not a layer around
it, the row keeps its element (and so its focus) when its list grows past the threshold
*/
export function rowElementProps(
  id: string,
  { position, setSize, offset, measureRef, focusRow }: WindowedRowProps
) {
  const focus = {
    onFocus: () => {
      focusRow?.(id, true)
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      const next = event.relatedTarget
      if (!(next instanceof Node && event.currentTarget.contains(next))) focusRow?.(id, false)
    }
  }
  if (position === undefined || offset === undefined) return focus
  const style: CSSProperties = { position: 'absolute', top: offset, left: 0, right: 0 }
  return {
    ...focus,
    role: 'listitem',
    ref: measureRef,
    'data-index': position - 1,
    'aria-setsize': setSize,
    'aria-posinset': position,
    style
  }
}
