// The app's license files as a list of entries to show and search: one for the app itself, then one
// per heading of the third-party file. Their text stays plain text, word for word.
import type { LicenseTexts } from '../../../shared/ipc-types'

export interface LicenseEntry {
  id: string
  title: string
  text: string
}

const HEADING = /^#{1,3} (.+)$/
// The third-party file fences each license text, so a heading inside one is part of that text
const FENCE = /^`{4}/

/**
The entries of both files, `appName` naming the app's own. Only the headings, which become the
titles, and the fence lines around the license texts are left out.
*/
export function licenseEntries({ app, thirdParty }: LicenseTexts, appName: string): LicenseEntry[] {
  const sections = [{ title: appName, lines: app.split(/\r?\n/) }]
  let isFenced = false
  for (const line of thirdParty.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      isFenced = !isFenced
      continue
    }
    const title = isFenced ? undefined : HEADING.exec(line)?.at(1)
    if (title === undefined) sections.at(-1)?.lines.push(line)
    else sections.push({ title, lines: [] })
  }
  return sections.map(({ title, lines }, index) => ({
    id: `${String(index)} ${title}`,
    title,
    text: lines.join('\n').trim()
  }))
}

/**
The entries that hold `query` in any case, those with it in their title first
*/
export function searchEntries(entries: readonly LicenseEntry[], query: string): LicenseEntry[] {
  const wanted = query.toLowerCase()
  const isMatch = (text: string): boolean => text.toLowerCase().includes(wanted)
  const named = entries.filter(({ title }) => isMatch(title))
  return [...named, ...entries.filter(({ title, text }) => !isMatch(title) && isMatch(text))]
}
