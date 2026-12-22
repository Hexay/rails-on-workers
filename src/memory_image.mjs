import { zstdDecompressSync } from "node:zlib";

// Memory is compressed in windows, so that restoring it never needs a second full copy.
export const WINDOW = 2 ** 20;

// index: [[address, packedLength], ...] for each window that is not all zeros, stored back to back in blob.
// `memory` must be fresh, since the skipped windows are left as they are.
export function unpackMemory({ index, blob }, memory) {
  const packed = new Uint8Array(blob);
  const target = new Uint8Array(memory.buffer);
  let offset = 0;
  for (const [address, length] of index) {
    target.set(zstdDecompressSync(packed.subarray(offset, offset + length), { chunkSize: WINDOW }), address);
    offset += length;
  }
}
