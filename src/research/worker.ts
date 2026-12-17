import { limitedError } from '../shared/requestLimits'
import { parentPort, workerData } from 'node:worker_threads'
import { runWork, reportSlice, type Work } from './tasks'
const w = workerData as Work
let last = 0
runWork(
  w,
  (label, done, total) => {
    if (Date.now() - last > 150) {
      parentPort!.postMessage({ progress: { label, done, total } })
      last = Date.now()
    }
  },
  {
    // History pages are read sequentially. Only listen while awaiting a permit.
    before(url) {
      return new Promise<void>((resolve, reject) => {
        parentPort!.once('message', ({ blocked }) => (blocked ? reject(limitedError(blocked)) : resolve()))
        parentPort!.postMessage({ permit: url })
      })
    },
    limited(url, limit) {
      parentPort!.postMessage({ url, limit })
    },
  },
)
  .then((result) => {
    if (w.op === 'backtest' || w.op === 'score') result = reportSlice(result, {})
    parentPort!.postMessage({ result })
  })
  .catch((e) =>
    parentPort!.postMessage({ error: String(e.message || e), until: e.localLimit ? e.until : undefined }),
  )
