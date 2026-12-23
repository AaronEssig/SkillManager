import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const shared = { '@shared': resolve(import.meta.dirname, 'src/shared') }

/** Writes the licenses of all libraries that end up in the app next to the code. */
const build = { license: { fileName: 'licenses.md' } }

export default defineConfig({
  main: {
    build,
    resolve: { alias: shared }
  },
  preload: {
    resolve: { alias: shared }
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    build,
    resolve: {
      alias: { ...shared, '@renderer': resolve(import.meta.dirname, 'src/renderer/src') }
    },
    plugins: [react()]
  }
})
