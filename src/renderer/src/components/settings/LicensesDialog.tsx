import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog'
import { Input } from '../ui/input'
import { ABOUT_COPY, licenseSearchText } from '../../lib/about-copy'
import { licenseEntries, searchEntries, type LicenseEntry } from '../../lib/license-entries'
import { userMessage } from '../../lib/utilities'

interface Loaded {
  entries: LicenseEntry[]
  /**
  Why there are no entries to show
  */
  error?: string
}

async function loadEntries(): Promise<Loaded> {
  try {
    const texts = await globalThis.api.about.licenseTexts()
    return { entries: licenseEntries(texts, ABOUT_COPY.name) }
  } catch (error) {
    return { entries: [], error: userMessage(error) }
  }
}

/**
The license texts with a search over them. They are asked for when this shows, not before.
*/
function LicenseReader() {
  const [loaded, setLoaded] = useState<Loaded>()
  const [query, setQuery] = useState('')
  const paneRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let isShown = true
    const load = async (): Promise<void> => {
      const result = await loadEntries()
      if (isShown) setLoaded(result)
    }
    void load()
    return () => {
      isShown = false
    }
  }, [])

  const entries = loaded?.entries ?? []
  const wanted = query.trim()
  const found = searchEntries(entries, wanted)
  const status =
    loaded === undefined
      ? ABOUT_COPY.loading
      : (loaded.error ?? licenseSearchText(wanted, found.length, entries.length))

  return (
    <>
      <div className="space-y-2">
        <Input
          type="search"
          aria-label={ABOUT_COPY.search}
          placeholder={ABOUT_COPY.search}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            // The best matches come first
            if (paneRef.current) paneRef.current.scrollTop = 0
          }}
        />
        {/* Always rendered, so a screen reader announces each change */}
        <p role="status" className="min-h-4 text-xs text-muted-foreground">
          {status}
        </p>
      </div>
      <div
        ref={paneRef}
        data-testid="license-entries"
        className="min-h-0 flex-1 space-y-6 overflow-y-auto pr-2"
      >
        {found.map(({ id, title, text }) => (
          <section key={id}>
            <h3 className="mb-1 text-sm font-medium">{title}</h3>
            <pre className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
              {text}
            </pre>
          </section>
        ))}
      </div>
    </>
  )
}

export function LicensesDialog({
  open,
  onOpenChange
}: Readonly<{ open: boolean; onOpenChange: (isOpen: boolean) => void }>) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[85vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle>{ABOUT_COPY.licensesTitle}</DialogTitle>
          <DialogDescription>{ABOUT_COPY.licensesAbout}</DialogDescription>
        </DialogHeader>
        <LicenseReader />
      </DialogContent>
    </Dialog>
  )
}
