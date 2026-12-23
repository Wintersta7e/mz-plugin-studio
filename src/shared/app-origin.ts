// The origin the built page loads from. The browser keeps saved data per origin, so renaming the
// scheme or the host would leave everything the user saved behind.

export const APP_SCHEME = 'app'
export const APP_HOST = 'bundle'

export const APP_PAGE_URL = 'app://bundle/index.html'

/**
The empty page of the same origin that takes over what an earlier version saved, before the app's
own page first loads
*/
export const HANDOVER_APP_URL = 'app://bundle/storage-handover.html'

/**
The localStorage entry that says the takeover is done; main writes it, and the app's page never
reads it
*/
export const ORIGIN_HANDOVER_KEY = 'mz-plugin-studio-origin-handover'
