// Drop custom sections (debug info, names) from a wasm module. usage: node tools/strip.mjs in.wasm out.wasm
import { readFileSync, writeFileSync } from "node:fs";

const [src, dst] = process.argv.slice(2);
const buf = readFileSync(src);
const parts = [buf.subarray(0, 8)];
const dropped = {};
let off = 8;
while (off < buf.length) {
  const start = off;
  const id = buf[off++];
  let size = 0, shift = 0, b;
  do { b = buf[off++]; size += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
  const end = off + size;
  if (id === 0) {
    const nameLen = buf[off];
    const name = buf.subarray(off + 1, off + 1 + nameLen).toString();
    dropped[name] = end - start;
  } else {
    parts.push(buf.subarray(start, end));
  }
  off = end;
}
const out = Buffer.concat(parts);
writeFileSync(dst, out);
const mib = (n) => (n / 2 ** 20).toFixed(1);
const top = Object.entries(dropped).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}=${mib(v)}`).join(" ");
console.log(`${mib(buf.length)} MiB -> ${mib(out.length)} MiB (dropped: ${top})`);
