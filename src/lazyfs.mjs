import { Directory, File } from "@bjorn3/browser_wasi_shim";

// index: {"/abs/path": [offset, length]} into blob. Files are read-only views over the blob, no copies.
export function treeFromBlob(index, blob) {
  const bytes = new Uint8Array(blob);
  const root = new Map();
  for (const [path, [offset, length]] of Object.entries(index)) {
    const parts = path.split("/").filter(Boolean);
    let dir = root;
    for (const name of parts.slice(0, -1)) {
      if (!dir.has(name)) dir.set(name, new Directory(new Map()));
      dir = dir.get(name).contents;
    }
    dir.set(parts.at(-1), new File(bytes.subarray(offset, offset + length), { readonly: true }));
  }
  return root;
}
