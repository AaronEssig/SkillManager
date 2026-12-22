// The thread behind CheckRunner: checks one skill per message.

import { parentPort } from 'node:worker_threads'
import type { CheckRequest } from './check-runner'
import { checkSkill } from './checks'

parentPort?.on('message', ({ skillDir, files }: CheckRequest) => {
  void checkSkill(skillDir, files).then((outcome) => parentPort?.postMessage(outcome))
})
