// Counts the components React renders, through the hook React's developer tools use. React reads
// the hook once, when `react-dom` loads, so a test imports this module before anything that loads
// `react-dom`; installed later, the hook sees no commit and every count stays 0.
import type { ReactElement } from 'react'
import { vi } from 'vitest'

// The parts of a React fiber the count reads
interface Fiber {
  readonly tag: number
  readonly key: ReactElement['key']
  readonly flags: number
  readonly type: unknown
  readonly child: unknown
  readonly sibling: unknown
  readonly alternate: unknown
}

interface FiberRoot {
  readonly current: Fiber
}

export interface RenderCount {
  readonly total: number
  readonly byName: ReadonlyMap<string, number>
  /**
  The renders inside each `rowComponent` (the row's own render included), keyed by that row's
  React key; a row nothing rendered in has no entry
  */
  readonly inRows: (rowComponent: string) => ReadonlyMap<string, number>
}

// A component a render sits in: its name and key, then the component around it
interface Ancestor {
  readonly name: string
  readonly key: ReactElement['key']
  readonly parent: Ancestor | undefined
}

// Function, forwardRef and memo components
const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15])
// The fiber flag React sets on a component that rendered in this commit
const PERFORMED_WORK = 1

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

// Whether a fiber's link leads to another fiber: React ends each chain with no object
const isFiber = (value: unknown): value is Fiber =>
  isObject(value) && 'tag' in value && 'sibling' in value

// The component a forwardRef or memo wrapper holds
function innerOf(wrapper: object): unknown {
  if ('render' in wrapper) return wrapper.render
  if ('type' in wrapper) return wrapper.type
  return undefined
}

function nameOf(type: unknown): string {
  let component = type
  while (isObject(component)) component = innerOf(component)
  if (typeof component !== 'function') return '?'
  return 'displayName' in component && typeof component.displayName === 'string'
    ? component.displayName
    : component.name
}

// The components rendered so far, each with the components around it, while a count runs
const counting: { rendered: Ancestor[] | undefined } = { rendered: undefined }

// Visits the fibers of a commit as the developer tools do: a subtree whose child did not change
// was not rendered again
function countFibers(parent: Fiber, around: Ancestor | undefined, rendered: Ancestor[]): void {
  for (let child = parent.child; isFiber(child); child = child.sibling) {
    const previous = isFiber(child.alternate) ? child.alternate : undefined
    const self = COMPONENT_TAGS.has(child.tag)
      ? { name: nameOf(child.type), key: child.key, parent: around }
      : undefined
    if (
      self !== undefined &&
      (previous === undefined || (child.flags & PERFORMED_WORK) === PERFORMED_WORK)
    ) {
      rendered.push(self)
    }
    if (previous?.child !== child.child) countFibers(child, self ?? around, rendered)
  }
}

// The key of the nearest `rowComponent` at or around a render; undefined outside every row
function rowKeyOf(render: Ancestor, rowComponent: string): string | undefined {
  for (let at: Ancestor | undefined = render; at !== undefined; at = at.parent) {
    if (at.name === rowComponent) return at.key ?? '(no key)'
  }
  return undefined
}

function rowsOf(rendered: readonly Ancestor[], rowComponent: string): ReadonlyMap<string, number> {
  const rows = new Map<string, number>()
  for (const render of rendered) {
    const key = rowKeyOf(render, rowComponent)
    if (key !== undefined) rows.set(key, (rows.get(key) ?? 0) + 1)
  }
  return rows
}

vi.stubGlobal('__REACT_DEVTOOLS_GLOBAL_HOOK__', {
  isDisabled: false,
  supportsFiber: true,
  renderers: new Map<number, unknown>(),
  // The id of the one renderer the tests load
  inject: (): number => 1,
  onCommitFiberRoot(_rendererId: number, root: FiberRoot): void {
    if (counting.rendered !== undefined) countFibers(root.current, undefined, counting.rendered)
  },
  onCommitFiberUnmount(): void {
    // unmounts are not counted
  },
  onPostCommitFiberRoot(): void {
    // nothing to do after a commit
  }
})

/**
Counts the components rendered in the commits `action` causes, by component name and by the row
each sits in.
*/
export async function countRenders(action: () => Promise<void>): Promise<RenderCount> {
  const rendered: Ancestor[] = []
  counting.rendered = rendered
  try {
    await action()
  } finally {
    counting.rendered = undefined
  }
  const byName = new Map<string, number>()
  for (const { name } of rendered) byName.set(name, (byName.get(name) ?? 0) + 1)
  return {
    total: rendered.length,
    byName,
    inRows: (rowComponent) => rowsOf(rendered, rowComponent)
  }
}
