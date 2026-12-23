import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Vite collects the licenses of the libraries, but this one comes without a
// text and contains the code of others. See electron-builder.yml.
describe('licenses/onnxruntime-web.txt', () => {
  it('belongs to the version that is built into the app', () => {
    const { version } = JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')) as { version: string }
    const text = readFileSync('licenses/onnxruntime-web.txt', 'utf8')
    expect(text.split(/\r?\n/)[0]).toBe(`ONNX Runtime Web ${version}`)
    expect(text).toContain('Copyright (c) Microsoft Corporation')
    expect(text).toContain('THIRD PARTY SOFTWARE NOTICES')
  })
})
