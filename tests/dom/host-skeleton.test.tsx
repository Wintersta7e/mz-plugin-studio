// While the code editor or the code preview loads, a skeleton fills its place: every Suspense
// boundary of the renderer falls back to it, and there is nothing in it to click or focus.
import path from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HostSkeleton } from '../../src/renderer/src/components/layout/HostSkeleton'
import { jsxElements } from '../helpers/jsx-elements'

const INTERACTIVE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable]'

describe('host skeleton', () => {
  it('is the fallback of every Suspense boundary', () => {
    const boundaries = jsxElements(path.join(process.cwd(), 'src/renderer/src'), 'Suspense').map(
      ({ location, attributes }) => ({ location, fallback: attributes.get('fallback') })
    )
    const empty = boundaries.filter(({ fallback }) => fallback === '{null}')
    process.stdout.write(
      `suspense: boundaries ${String(boundaries.length)}, null fallbacks ${String(empty.length)}\n`
    )

    expect(boundaries).not.toHaveLength(0)
    expect(boundaries.filter(({ fallback }) => fallback !== '{<HostSkeleton />}')).toStrictEqual([])
  })

  it('fills its host with shimmering placeholders and offers nothing to focus', () => {
    render(<HostSkeleton />)
    const matching = (selector: string): HTMLElement[] =>
      screen.queryAllByText(() => true, { selector })

    expect(screen.getByRole('generic', { busy: true })).toHaveClass('h-full', 'w-full')
    expect(matching('[aria-busy="true"] > .shimmer')).not.toHaveLength(0)
    expect(matching(INTERACTIVE)).toHaveLength(0)
  })
})
