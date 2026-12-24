import { useCallback, useRef } from 'react'

/**
What gets the focus back when the dialog that takes it now closes. An item of a menu is gone with
its menu, so the button that opened the menu stands in for it.
*/
function focusOwner(): Element | undefined {
  const focused = document.activeElement ?? undefined
  const menu = focused?.closest('[role="menu"]')
  if (!menu) return focused
  const menuButton = menu.getAttribute('aria-labelledby')
  return [...document.querySelectorAll('button')].find(({ id }) => id === menuButton)
}

/**
Gives the focus back when a dialog closes. Radix gives it back only to a trigger of its own, and no
dialog of the app has one. `noteOwner` runs as the dialog opens, before it takes the focus;
`giveBack` runs once it is gone.
*/
export function useFocusReturn(): { noteOwner: () => void; giveBack: () => void } {
  const ownerRef = useRef<Element>(undefined)
  const noteOwner = useCallback(() => {
    ownerRef.current = focusOwner()
  }, [])
  const giveBack = useCallback(() => {
    // What the dialog did can have put the focus where the user goes on: it stays there
    if (document.activeElement !== document.body) return
    const owner = ownerRef.current
    if (owner instanceof HTMLElement) owner.focus()
    // Gone or turned off meanwhile: the main view keeps the next Tab off the window's top
    const hasFocus = owner?.isSameNode(document.activeElement) ?? false
    if (!hasFocus) document.querySelector('main')?.focus()
  }, [])
  return { noteOwner, giveBack }
}
