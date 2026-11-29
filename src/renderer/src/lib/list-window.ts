// How a long editor list mounts only part of its rows. No imports: the end-to-end flow reads
// these numbers too.

/**
A list longer than this mounts only the rows in its view, plus a few around them
*/
export const VIRTUALIZE_ABOVE = 50

/**
Rows mounted above and below the ones in view, so a short scroll shows no empty space
*/
export const LIST_OVERSCAN = 8

/**
Rows that stay mounted wherever the list scrolls: the expanded one, the dragged one, the drop
target and the one holding focus
*/
export const PINNED_ROWS_MAX = 4
