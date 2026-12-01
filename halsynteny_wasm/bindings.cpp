// Emscripten bindings for halSynteny's chaining: hal/psl_merger.cpp and
// hal/psl_io.cpp, from HAL, unchanged (see README.md).

#include <emscripten/bind.h>
#include <emscripten/heap.h>
#include <emscripten/val.h>

#include <cstdint>
#include <string>
#include <vector>

#include "psl_io.h"
#include "psl_merger.h"

using namespace emscripten;

// A typed_memory_view points into WASM memory, which later allocations can
// move, so the returned arrays are copies owned by JS.
template <typename T>
static val toTypedArray(const std::vector<T>& values) {
    return val(typed_memory_view(values.size(), values.data())).call<val>("slice");
}

static val errorResult(const std::string& message) {
    val result = val::object();
    result.set("error", message);
    return result;
}

// Anchors are gapless matches between a query sequence (a haplotype walk) and
// the target (the reference), grouped by walk: walk w's anchors are
// [walkOffsets[w], walkOffsets[w + 1]). Each has qStart, tStart, size and
// strand (0 for "++", 1 for "+-", whose tStart is on the target's reverse
// complement, as halSynteny's hal2psl.cpp makes it); qSizes has each walk's
// length and tSize the target's.
//
// This is halSynteny's makeSyntenyBlocks (dag_merge, then construct_psl for
// each chain) one walk at a time: dag_merge chains each query sequence on its
// own anyway, so the blocks are the same, and only one walk's anchors are
// held at once. Returns one entry per synteny block, as parallel typed arrays:
// walk, qStart, qEnd, tStart, tEnd (on the target's forward strand, as in the
// PSL record), strand, matched bases and anchor count.
static val syntenyBlocks(const val& jsWalkOffsets, const val& jsQStarts, const val& jsTStarts,
                         const val& jsSizes, const val& jsStrands, const val& jsQSizes,
                         double tSize, double minBlockSize, double maxAnchorDistance) {
    const auto walkOffsets = convertJSArrayToNumberVector<std::uint32_t>(jsWalkOffsets);
    const auto qStarts = convertJSArrayToNumberVector<std::uint32_t>(jsQStarts);
    const auto tStarts = convertJSArrayToNumberVector<std::uint32_t>(jsTStarts);
    const auto sizes = convertJSArrayToNumberVector<std::uint32_t>(jsSizes);
    const auto strands = convertJSArrayToNumberVector<std::uint8_t>(jsStrands);
    const auto qSizes = convertJSArrayToNumberVector<std::uint32_t>(jsQSizes);
    const std::size_t anchorCount = qStarts.size();
    if (walkOffsets.empty() || walkOffsets.size() != qSizes.size() + 1 ||
        walkOffsets.back() != anchorCount || tStarts.size() != anchorCount ||
        sizes.size() != anchorCount || strands.size() != anchorCount) {
        return errorResult("anchor arrays don't match the walk offsets");
    }

    std::vector<std::uint32_t> walk, qStart, qEnd, tStart, tEnd, matched, anchors;
    std::vector<std::uint8_t> strand;
    for (std::size_t w = 0; w + 1 < walkOffsets.size(); w++) {
        if (walkOffsets[w] > walkOffsets[w + 1]) {
            return errorResult("walk offsets must not decrease");
        }
        std::vector<PslBlock> blocks;
        blocks.reserve(walkOffsets[w + 1] - walkOffsets[w]);
        for (std::uint32_t i = walkOffsets[w]; i < walkOffsets[w + 1]; i++) {
            blocks.emplace_back(qStarts[i], tStarts[i], sizes[i], strands[i] ? "+-" : "++",
                                std::to_string(w), "target", qSizes[w], static_cast<int>(tSize));
        }
        const auto chains = dag_merge(blocks, static_cast<hal_size_t>(minBlockSize),
                                      static_cast<hal_size_t>(maxAnchorDistance));
        for (const auto& chain : chains) {
            const Psl psl = psl_io::construct_psl(chain);
            walk.push_back(static_cast<std::uint32_t>(w));
            qStart.push_back(static_cast<std::uint32_t>(psl.qStart));
            qEnd.push_back(static_cast<std::uint32_t>(psl.qEnd));
            tStart.push_back(static_cast<std::uint32_t>(psl.tStart));
            tEnd.push_back(static_cast<std::uint32_t>(psl.tEnd));
            strand.push_back(psl.strand == "+-" ? 1 : 0);
            matched.push_back(static_cast<std::uint32_t>(psl.match));
            anchors.push_back(static_cast<std::uint32_t>(psl.blockCount));
        }
    }

    val result = val::object();
    result.set("walk", toTypedArray(walk));
    result.set("qStart", toTypedArray(qStart));
    result.set("qEnd", toTypedArray(qEnd));
    result.set("tStart", toTypedArray(tStart));
    result.set("tEnd", toTypedArray(tEnd));
    result.set("strand", toTypedArray(strand));
    result.set("matched", toTypedArray(matched));
    result.set("anchors", toTypedArray(anchors));
    return result;
}

// The module's WebAssembly memory, which only grows: its size is the most
// it has needed so far.
static double heapBytes() {
    return static_cast<double>(emscripten_get_heap_size());
}

EMSCRIPTEN_BINDINGS(halsynteny) {
    function("syntenyBlocks", &syntenyBlocks);
    function("heapBytes", &heapBytes);
}
