// Compress a VM's linear memory; the format is described in src/memory_image.mjs.
import { constants, zstdCompressSync } from "node:zlib";
import { WINDOW } from "../../src/memory_image.mjs";

// Returns {index, blob}.
export function packMemory(memory) {
  const zeros = Buffer.alloc(WINDOW);
  const index = [];
  const chunks = [];
  for (let address = 0; address < memory.length; address += WINDOW) {
    const window = memory.subarray(address, address + WINDOW);
    if (window.equals(zeros.subarray(0, window.length))) continue;
    const packed = zstdCompressSync(window, { params: { [constants.ZSTD_c_compressionLevel]: 19 } });
    index.push([address, packed.length]);
    chunks.push(packed);
  }
  return { index, blob: Buffer.concat(chunks) };
}
