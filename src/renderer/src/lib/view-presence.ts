import { createContext } from 'react'

/**
Whether the plugin view around a component stays on screen. False while the view fades out for
another tab's: it then already shows that tab's data, but whatever it opens is gone with it.
*/
export const ViewPresenceContext = createContext(true)
