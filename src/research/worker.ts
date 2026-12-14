import { parentPort, workerData } from 'node:worker_threads'
import { runWork, reportSlice, type Work } from './tasks'
const w = workerData as Work
let last = 0
runWork(w, (label, done, total) => {
  if (Date.now() - last > 150) {
    parentPort!.postMessage({ progress: { label, done, total } })
    last = Date.now()
  }
})
  .then((result) => {
    if (w.op === 'backtest' || w.op === 'score') result = reportSlice(result, {})
    parentPort!.postMessage({ result })
  })
  .catch((e) => parentPort!.postMessage({ error: String(e.message || e) }))
