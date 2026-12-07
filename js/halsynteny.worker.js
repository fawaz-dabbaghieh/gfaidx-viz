/**
 * halSynteny Web Worker
 * Chains anchors into synteny blocks in a background thread
 */

import createHalSyntenyModule from './halsynteny.js';

const modulePromise = createHalSyntenyModule();

// Handle messages from main thread
self.onmessage = async function(e) {
    const { type, id, data } = e.data;
    if (type !== 'synteny-blocks') {
        console.error('Unknown message type:', type);
        return;
    }

    try {
        const module = await modulePromise;

        const startTime = performance.now();
        const result = module.syntenyBlocks(
            data.walkOffsets, data.qStarts, data.tStarts, data.sizes, data.strands,
            data.qSizes, data.tSize, data.minBlockSize, data.maxAnchorDistance,
        );
        const duration = performance.now() - startTime;

        if (result.error) {
            throw new Error(result.error);
        }

        // The typed arrays are handed over rather than copied.
        self.postMessage(
            { type: 'synteny-result', id, success: true, result, duration, heapBytes: module.heapBytes() },
            [result.walk, result.qStart, result.qEnd, result.tStart, result.tEnd, result.strand,
             result.matched, result.anchors].map(array => array.buffer),
        );
    } catch (error) {
        self.postMessage({
            type: 'synteny-result',
            id,
            success: false,
            error: error.message
        });
    }
};
