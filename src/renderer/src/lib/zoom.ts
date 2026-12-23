/**
The sizes the whole window can be shown at, 1 being the plain one
*/
export const ZOOM_FACTORS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5] as const

export type ZoomFactor = (typeof ZOOM_FACTORS)[number]

/**
The next larger (1) or smaller (-1) size after `current`, which itself is the answer at the end of
the list
*/
export function stepZoom(current: ZoomFactor, direction: 1 | -1): ZoomFactor {
  return ZOOM_FACTORS[ZOOM_FACTORS.indexOf(current) + direction] ?? current
}
