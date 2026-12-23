import '@testing-library/jest-dom/vitest'
import { beforeEach, vi } from 'vitest'
import { createFakeApi } from '../helpers/fake-api'
import { InertResizeObserver } from '../helpers/inert-resize-observer'
import { resetMonacoStub } from './monaco-stub'

// The stub's components take the props the editor hosts pass, not the library's prop types, so
// the mock is checked for the names it replaces. The library's default export is its Editor.
vi.mock<Record<'default' | 'Editor' | 'DiffEditor', unknown>>(
  import('@monaco-editor/react'),
  async () => {
    const stub = await import('./monaco-stub')
    return { ...stub, default: stub.Editor }
  }
)
// The editor hosts import the bundled editor's setup; the stub above stands in for the editor
vi.mock(import('../../src/renderer/src/lib/monaco-setup'), () => ({}))
vi.mock(import('../../src/renderer/src/lib/monaco-typescript'), () => ({}))

// jsdom has no ResizeObserver; Radix ScrollArea observes its viewport on mount, and the divider
// beside the code preview the row it sits in.
// Stubbed again before each test, since a test may restore every stubbed global after itself.
// The preload's api is always there in the app; a test replaces it to drive members of its own.
beforeEach(() => {
  resetMonacoStub()
  vi.stubGlobal('ResizeObserver', InertResizeObserver)
  vi.stubGlobal('api', createFakeApi())
})

// jsdom has no pointer capture and no scrolling; Radix Select checks and releases the capture
// when it opens and scrolls the chosen item into view.
Element.prototype.hasPointerCapture = () => false
Element.prototype.releasePointerCapture = () => {
  // no capture to release: jsdom never sets one
}
Element.prototype.scrollIntoView = () => {
  // nothing to scroll: jsdom lays nothing out
}
// Nor can it say whether an element is drawn; a test of a hidden one answers for itself
Element.prototype.checkVisibility = () => true
