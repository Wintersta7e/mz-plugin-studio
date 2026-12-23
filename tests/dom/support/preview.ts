import { screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'

/**
Waits until the app shows the code preview. The app loads it lazily, and React reveals a lazy
view only after its suspense throttle, so the preview appears about half a second after the
app renders, and later on a loaded machine: too close to a find query's one-second default.
*/
export async function previewShown(): Promise<void> {
  await screen.findByTestId('code-preview', {}, { timeout: 10_000 })
}

/**
Waits until the preview's error and warning counts stop bouncing. A count bounces for a moment
after it changes, the app's first render included, and a timer ends the bounce: when that timer
fires while a test awaits something outside act, the disk say, React reports the update outside
act. A fast machine ends such a test before the timer and a slow one is still waiting on the app
then, so only a runner in between saw it.
*/
export async function validationCountsStill(): Promise<void> {
  await waitFor(
    () => {
      for (const count of screen.queryAllByText(/^\d+ (?:error|warning)s?$/))
        expect(count).not.toHaveClass('animate-badge-bounce')
    },
    { timeout: 10_000 }
  )
}

/**
Waits until the plugin view that stays shows a diff, and returns the diff's left side. After a
switch of tabs the view of the tab before fades out first, already showing the next tab's data:
a diff in there is gone a moment later.
*/
export async function diffShown(): Promise<HTMLElement> {
  return waitFor(
    () => {
      const view = screen.getByTestId('plugin-view')
      if (view.hasAttribute('inert')) throw new Error('the plugin view is fading out')
      return within(view).getByTestId('monaco-diff-original')
    },
    { timeout: 10_000 }
  )
}
