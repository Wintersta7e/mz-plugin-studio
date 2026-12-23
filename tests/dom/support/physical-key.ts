/**
The physical key a US keyboard reports for the last part of `key`, such as `KeyS` for `ctrl+s`
*/
export function physicalKey(key: string): string {
  const name = key.slice(key.lastIndexOf('+') + 1)
  if (name === ',') return 'Comma'
  if (name === '=') return 'Equal'
  if (name === '-') return 'Minus'
  if (/^[a-z]$/.test(name)) return `Key${name.toUpperCase()}`
  return /^\d$/.test(name) ? `Digit${name}` : name.toUpperCase()
}
