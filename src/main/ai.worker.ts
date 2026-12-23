// The thread with the AI model: looks at one skill per message. The model is
// read for the first one and stays in memory until the thread ends.

import fs from 'node:fs/promises'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { parentPort } from 'node:worker_threads'
import * as ort from 'onnxruntime-web'
import ortModule from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?asset'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?asset'
import { Detector } from './ai/detector'
import type { AiRequest } from './ai/request'
import { readTexts } from './ai/texts'

ort.env.wasm.wasmPaths = { mjs: pathToFileURL(ortModule).href, wasm: pathToFileURL(ortWasm).href }
// The other half of the processor is for everything else on the computer.
ort.env.wasm.numThreads = Math.min(4, Math.max(1, Math.floor(os.availableParallelism() / 2)))

let detector: Promise<Detector> | undefined

parentPort?.on('message', ({ model, skillDir, files }: AiRequest) => {
  detector ??= fs.readFile(model).then((data) => Detector.load(data))
  // An error ends the thread, and the one who asked gets it, see thread.ts.
  void detector.then(async (d) => parentPort?.postMessage(await d.check(await readTexts(skillDir, files))))
})
