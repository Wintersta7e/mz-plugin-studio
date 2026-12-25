import { create } from 'zustand'

export type ToastType = 'success' | 'error' | 'info' | 'warning'

/**
A button on a toast; clicking it closes the toast and runs `run`. `onDismiss` runs instead when the
toast closes in any other way, so what the button would have used can be let go.
*/
export interface ToastAction {
  label: string
  run: () => void
  onDismiss?: () => void
}

export interface Toast {
  id: string
  type: ToastType
  message: string
  duration: number
  createdAt: number
  subject?: string
  action?: ToastAction
}

/**
`subject` is what the toast is about: a second toast about it takes the place of the first. Its time
runs only while the app's window has the focus.
*/
type AddToastInput = {
  type: ToastType
  message: string
  duration?: number
} & ({ action?: ToastAction; subject?: never } | { action?: never; subject: string })

// Past this, timed toasts without an action make room, news before a warning or an error and the
// oldest first; the others stay until dismissed
const MAX_TOASTS = 5

// Long enough to read an error, a refusal, a Save All report or why a project did not open
export const NOTICE_MS = 10_000

interface ToastState {
  toasts: Toast[]
  addToast: (input: AddToastInput) => void
  dismiss: (id: string) => void
  dismissAll: () => void
  /**
  Closes a toast and runs its action.
  */
  runAction: (id: string) => void
  /**
  Stops a timed toast's countdown while the user reads or uses it.
  */
  pause: (id: string) => void
  /**
  Restarts a paused toast's countdown with the time it had left.
  */
  resume: (id: string) => void
}

// Each timed toast's countdown: `handle` is null while paused, with `left` ms to go
interface Countdown {
  handle: ReturnType<typeof setTimeout> | null
  endsAt: number
  left: number
}
const timerMap = new Map<string, Countdown>()

// Whether the toast is open and its countdown waits
const isPaused = (id: string): boolean => timerMap.get(id)?.handle === null

const isEvictable = (toast: Toast): boolean => toast.duration > 0 && toast.action === undefined

const isNews = ({ type }: Toast): boolean => type === 'info' || type === 'success'

/**
The toasts that make room for `added`, the newest of `toasts`
*/
function evictedFor(added: Toast, toasts: readonly Toast[]): Set<Toast> {
  const evictable = toasts
    .filter((toast) => toast !== added && isEvictable(toast))
    // A toast that took the place of another is newer than its place says
    .toSorted((a, b) => a.createdAt - b.createdAt)
  const inOrder = [
    ...evictable.filter((toast) => isNews(toast)),
    ...evictable.filter((toast) => !isNews(toast))
  ]
  return new Set(inOrder.slice(0, Math.max(0, toasts.length - MAX_TOASTS)))
}

function stopCountdown(id: string): void {
  const handle = timerMap.get(id)?.handle
  if (handle !== undefined && handle !== null) clearTimeout(handle)
  timerMap.delete(id)
}

export const useToastStore = create<ToastState>((set, get) => {
  let counter = 0
  const startCountdown = (id: string, ms: number): void => {
    const handle = setTimeout(() => {
      timerMap.delete(id)
      get().dismiss(id)
    }, ms)
    timerMap.set(id, { handle, endsAt: Date.now() + ms, left: ms })
  }

  // Closes a toast and answers its action, if it is open and has one
  const take = (id: string): ToastAction | undefined => {
    const action = get().toasts.find((t) => t.id === id)?.action
    stopCountdown(id)
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
    return action
  }

  return {
    toasts: [],

    addToast: (input) => {
      const open =
        input.subject === undefined
          ? undefined
          : get().toasts.find(({ subject }) => subject === input.subject)
      // Under the id of the open one, whose place it takes, the focus and the pointer stay on it
      const id = open?.id ?? `toast-${String(++counter)}-${String(Date.now())}`
      const duration = input.duration ?? 3000
      const toast: Toast = {
        id,
        type: input.type,
        message: input.message,
        duration,
        createdAt: Date.now(),
        ...(input.subject !== undefined && { subject: input.subject }),
        ...(input.action && { action: input.action })
      }

      set((state) => {
        const next =
          open === undefined
            ? [...state.toasts, toast]
            : state.toasts.map((t) => (t === open ? toast : t))
        const evicted = evictedFor(toast, next)
        for (const { id: gone } of evicted) stopCountdown(gone)
        return { toasts: next.filter((t) => !evicted.has(t)) }
      })

      const isHeld = isPaused(id)
      stopCountdown(id)
      if (duration <= 0) return
      if (isHeld) timerMap.set(id, { handle: null, endsAt: 0, left: duration })
      else startCountdown(id, duration)
    },

    dismiss: (id) => {
      take(id)?.onDismiss?.()
    },

    dismissAll: () => {
      const actions = get().toasts.map(({ action }) => action)
      for (const id of timerMap.keys()) stopCountdown(id)
      set({ toasts: [] })
      for (const action of actions) action?.onDismiss?.()
    },

    runAction: (id) => {
      take(id)?.run()
    },

    pause: (id) => {
      const countdown = timerMap.get(id)
      if (countdown === undefined || countdown.handle === null) return
      clearTimeout(countdown.handle)
      timerMap.set(id, { ...countdown, handle: null, left: countdown.endsAt - Date.now() })
    },

    resume: (id) => {
      const countdown = timerMap.get(id)
      if (countdown?.handle !== null) return
      startCountdown(id, Math.max(0, countdown.left))
    }
  }
})
