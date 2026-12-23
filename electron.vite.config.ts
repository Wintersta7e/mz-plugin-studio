import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'
import packageJson from './package.json'

/**
Writes the hash of the native module the app ships into the main bundle's folder. The module lies
outside the packaged archive, so the app checks it against this before it loads it.
*/
function nativePin(): Plugin {
  return {
    name: 'native-pin',
    writeBundle({ dir: directory = 'out/main' }) {
      const file = `prebuilds/${process.platform}-${process.arch}/classic-level.node`
      const bytes = readFileSync(path.resolve('node_modules/classic-level', file))
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      writeFileSync(
        path.join(directory, 'native-pin.json'),
        `${JSON.stringify({ file, sha256 })}\n`
      )
    }
  }
}

export default defineConfig({
  // Dependencies stay external in the main and preload bundles: electron-vite's default
  main: { plugins: [nativePin()] },
  preload: {},
  renderer: {
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version)
    },
    resolve: {
      alias: [
        { find: '@renderer', replacement: path.resolve('src/renderer/src') },
        { find: '@', replacement: path.resolve('src/renderer/src') },
        // The code editor imports its own copy of the HTML sanitizer, which lags the fixed
        // release; this sends that one import to the dompurify package the lockfile pins,
        // resolved here so the dependency is named where it is used
        {
          find: /^\.\/dompurify\/dompurify\.js$/,
          replacement: fileURLToPath(import.meta.resolve('dompurify'))
        }
      ]
    },
    // The portable app unpacks its files on every start, so the renderer ships minified; its
    // source maps are written for the start-script check and left out of the package. Licence
    // headers stay: minifying drops them by default, and they name each bundled copy's release
    build: {
      minify: true,
      sourcemap: 'hidden',
      rolldownOptions: { output: { comments: { legal: true } } }
    },
    plugins: [react(), tailwindcss()]
  }
})
