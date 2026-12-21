// View of the C heap (wasi-libc's dlmalloc, wasm32) inside a captured linear memory.
// A chunk's header word is at chunk+4 and its payload at chunk+8, 16-byte aligned. Header bits: 0 = the
// previous chunk is in use, 1 = this chunk is in use; the rest is the chunk size.
const STEP = 16;
const PHASE = 8;

// All chunks as [{at, size, used}] in address order, searching from address `from`.
// The heap start is not exported, so take the address whose chain of consistent headers to the end of
// memory is longest; a stray match in static data skips real chunks and gives a shorter chain.
export function heapChunks(memory, from) {
  const words = new Uint32Array(memory.buffer, memory.byteOffset, memory.byteLength >> 2);
  const end = memory.byteLength;
  const first = Math.ceil((from - PHASE) / STEP) * STEP + PHASE;
  const slot = (at) => (at - first) / STEP;
  const chain = new Uint32Array(slot(end - PHASE) + 1);
  const header = (at) => words[(at + 4) >> 2];
  let best = -1;
  for (let at = end - PHASE; at >= first; at -= STEP) {
    const head = header(at);
    const size = head & ~7;
    const next = at + size;
    // the segment ends in a few fencepost words that are not a regular chunk
    if (size === 0 || size % STEP || next > end - PHASE) { chain[slot(at)] = end - at <= 128 ? 1 : 0; continue; }
    const tail = chain[slot(next)];
    const consistent = tail === 1 || (header(next) & 1) === ((head >> 1) & 1);
    chain[slot(at)] = tail && consistent ? tail + 1 : 0;
    if (best < 0 || chain[slot(at)] > chain[slot(best)]) best = at;
  }
  const chunks = [];
  for (let at = best; chain[slot(at)] > 1; at += header(at) & ~7) {
    chunks.push({ at, size: header(at) & ~7, used: (header(at) & 2) !== 0 });
  }
  return chunks;
}

// Bytes at the start of a free chunk that hold its header and free-list or tree links.
const FREE_CHUNK_LINKS = 32;

// Zero the stale contents of free chunks at or above `from`; free() leaves them behind and they compress to nothing.
// `from` must be past all static data, where a stray match could look like a chunk. Returns bytes covered.
export function clearFreeChunks(memory, from) {
  let cleared = 0;
  for (const { at, size, used } of heapChunks(memory, from)) {
    if (used || size <= FREE_CHUNK_LINKS) continue;
    memory.fill(0, at + FREE_CHUNK_LINKS, at + size);
    cleared += size - FREE_CHUNK_LINKS;
  }
  return cleared;
}
