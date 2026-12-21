import { inflateRawSync } from "node:zlib";
import { Directory, File } from "@bjorn3/browser_wasi_shim";

// A read-only file kept compressed until something reads it.
class PackedFile extends File {
  #packed;
  #length;
  #bytes;
  constructor(packed, length) {
    super([], { readonly: true });
    this.#packed = packed;
    this.#length = length;
  }
  get data() {
    if (!this.#bytes) {
      const raw = inflateRawSync(this.#packed);
      this.#bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    }
    return this.#bytes;
  }
  set data(_) {} // File's constructor assigns it
  get size() { return BigInt(this.#length); }
}

// index: {"/abs/path": [offset, packedLength, length]} into blob, which holds each file deflated on its own.
export function treeFromBlob(index, blob) {
  const bytes = new Uint8Array(blob);
  const root = new Map();
  for (const [path, [offset, packedLength, length]] of Object.entries(index)) {
    const parts = path.split("/").filter(Boolean);
    let dir = root;
    for (const name of parts.slice(0, -1)) {
      if (!dir.has(name)) dir.set(name, new Directory(new Map()));
      dir = dir.get(name).contents;
    }
    dir.set(parts.at(-1), new PackedFile(bytes.subarray(offset, offset + packedLength), length));
  }
  return root;
}
