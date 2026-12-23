import { vi } from 'vitest'

/**
Stands in for the browser's ResizeObserver where nothing is laid out: it never reports a size
*/
export class InertResizeObserver {
  observe = vi.fn<(target: Element) => void>()
  unobserve = vi.fn<() => void>()
  disconnect = vi.fn<() => void>()
}
