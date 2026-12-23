// The page's default Trusted Types policy. The content policy lets no plain text reach a script or
// markup sink; the browser asks the default policy about each one that tries. It admits what the
// app is known to send there, each as an exact constant, and refuses the rest: a refused sink
// throws, and the refusal reaches the log. It is the default policy because the typed `Worker`
// constructor takes no trusted value from a policy of another name.

declare global {
  // Part of every page of this browser version, absent from TypeScript's own declarations
  var trustedTypes: {
    createPolicy(
      name: string,
      rules: {
        createHTML(text: string): string | undefined
        createScriptURL(url: string): string | undefined
      }
    ): unknown
  }
}

// Empty until the code editor's setup, which loads with the first editor shown, names its files
const workerUrls = new Set<string>()

/**
The style text each component package writes into the page as markup, hiding the native scroll bar
under its own, by package name
@internal exported for tests
*/
export const LIBRARY_STYLES: ReadonlyMap<string, string> = new Map([
  [
    '@radix-ui/react-scroll-area',
    '[data-radix-scroll-area-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-scroll-area-viewport]::-webkit-scrollbar{display:none}'
  ],
  [
    '@radix-ui/react-select',
    '[data-radix-select-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-select-viewport]::-webkit-scrollbar{display:none}'
  ]
])

const STYLE_TEXTS = new Set(LIBRARY_STYLES.values())

/**
Admits the bundled worker files at `urls` as script addresses, each exactly as spelled
*/
export function admitWorkerFiles(urls: readonly string[]): void {
  for (const url of urls) workerUrls.add(url)
}

/**
Installs the policy; the page may have one, so this runs once, before anything renders
*/
export function installDefaultPolicy(): void {
  trustedTypes.createPolicy('default', {
    createHTML: (text) => (STYLE_TEXTS.has(text) ? text : undefined),
    createScriptURL: (url) => (workerUrls.has(url) ? url : undefined)
  })
}
