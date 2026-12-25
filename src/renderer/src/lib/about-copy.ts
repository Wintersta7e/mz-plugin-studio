// Every text of the About tab and of the licenses it opens. The README says some of them too, in the
// same words.

export const ABOUT_COPY = {
  tab: 'About',
  name: 'MZ Plugin Studio',
  copyright: 'Copyright (c) 2026 MZ Plugin Studio Contributors',
  license: 'Free to use, change and share under the MIT License.',
  trademark:
    'RPG MAKER is a registered trademark or trademark owned by Gotcha Gotcha Games Inc. MZ Plugin Studio is an unofficial tool. It is not made, endorsed or supported by Gotcha Gotcha Games Inc.',
  privacy: 'The app collects no data and sends nothing on its own.',
  readLicenses: 'Read Licenses',
  licensesTitle: 'Licenses',
  licensesAbout: 'The license of MZ Plugin Studio, then those of the other software in it.',
  search: 'Search the licenses',
  loading: 'Loading…'
} as const

/**
What a search found, for the line above the entries; empty while nothing is searched for
*/
export function licenseSearchText(query: string, found: number, all: number): string {
  if (query === '') return ''
  if (found === 0) return `No entry has “${query}”.`
  return `${String(found)} of ${String(all)} entries have “${query}”.`
}
