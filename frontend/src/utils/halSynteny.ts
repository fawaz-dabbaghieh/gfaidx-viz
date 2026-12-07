// Runs halSynteny's chaining (halsynteny_wasm/, through js/halsynteny.worker.js)
// off the main thread.

import type { Anchors, ChainedBlocks, SyntenySettings } from './syntenyBlocks'

interface WorkerResponse {
  id: number
  success: boolean
  result?: ChainedBlocks
  duration?: number
  heapBytes?: number
  error?: string
}

interface PendingRequest {
  resolve: (result: ChainedBlocks) => void
  reject: (error: Error) => void
}

let worker: Worker | null = null
let nextRequestId = 0
const pendingRequests = new Map<number, PendingRequest>()

// Created on first use, so the WASM is only loaded once someone asks for
// synteny blocks.
function getWorker(): Worker {
  if (worker) return worker

  // Relative, like the other workers, so subdirectory deployments work.
  worker = new Worker('./js/halsynteny.worker.js', { type: 'module' })
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const { id, success, result, error } = event.data
    const pending = pendingRequests.get(id)
    if (!pending) return
    pendingRequests.delete(id)
    if (success && result) {
      pending.resolve(result)
    } else {
      pending.reject(new Error(error || 'Finding synteny blocks failed'))
    }
  }
  worker.onerror = event => {
    for (const pending of pendingRequests.values()) {
      pending.reject(new Error(event.message || 'The synteny worker failed to load'))
    }
    pendingRequests.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

// Chains anchors into synteny blocks. The anchor arrays are handed to the
// worker, not copied, so they can't be used again afterwards.
export function chainAnchors(
  anchors: Anchors,
  settings: SyntenySettings,
): Promise<ChainedBlocks> {
  const id = nextRequestId++
  const { walkOffsets, qStarts, tStarts, sizes, strands, qSizes, tSize } = anchors
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject })
    getWorker().postMessage(
      {
        type: 'synteny-blocks',
        id,
        data: {
          walkOffsets,
          qStarts,
          tStarts,
          sizes,
          strands,
          qSizes,
          tSize,
          minBlockSize: settings.minBlockSize,
          maxAnchorDistance: settings.maxAnchorDistance,
        },
      },
      [walkOffsets, qStarts, tStarts, sizes, strands, qSizes].map(array => array.buffer),
    )
  })
}

// Ends the worker; the next request starts a fresh one. Like the other
// workers, its WebAssembly memory otherwise stays at its largest size.
export function releaseHalSyntenyWorker() {
  if (!worker) return
  worker.terminate()
  worker = null
  for (const pending of pendingRequests.values()) {
    pending.reject(new Error('Finding synteny blocks was cancelled'))
  }
  pendingRequests.clear()
}
