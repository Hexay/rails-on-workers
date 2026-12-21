// Minimal wasm binary reader/writer: just enough to export globals and to bake a memory+globals snapshot.

export const SEC = { custom: 0, import: 2, memory: 5, global: 6, export: 7, start: 8, data: 11, dataCount: 12 };

class Reader {
  constructor(buf, pos = 0) { this.buf = buf; this.pos = pos; }
  byte() { return this.buf[this.pos++]; }
  u32() {
    let result = 0, shift = 0, b;
    do { b = this.buf[this.pos++]; result += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
    return result;
  }
  skipLeb() { while (this.buf[this.pos++] & 0x80); }
  name() { const n = this.u32(); const s = this.buf.subarray(this.pos, this.pos + n).toString(); this.pos += n; return s; }
  limits() { const flags = this.byte(); const min = this.u32(); const max = flags & 1 ? this.u32() : undefined; return { flags, min, max }; }
}

export function uleb(n) {
  const out = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n);
  return Buffer.from(out);
}

function sleb(value) {
  let n = BigInt(value);
  const out = [];
  for (;;) {
    const b = Number(n & 0x7fn);
    n >>= 7n;
    if ((n === 0n && !(b & 0x40)) || (n === -1n && b & 0x40)) { out.push(b); break; }
    out.push(b | 0x80);
  }
  return Buffer.from(out);
}

export function parseSections(buf) {
  const sections = [];
  const r = new Reader(buf, 8);
  while (r.pos < buf.length) {
    const id = r.byte();
    const size = r.u32();
    sections.push({ id, body: buf.subarray(r.pos, r.pos + size) });
    r.pos += size;
  }
  return sections;
}

export function assemble(buf, sections) {
  const parts = [buf.subarray(0, 8)];
  for (const s of sections) parts.push(Buffer.from([s.id]), uleb(s.body.length), s.body);
  return Buffer.concat(parts);
}

const find = (sections, id) => sections.find((s) => s.id === id);

// Bytes of memory the module starts with, which covers all of its static data.
export function initialMemoryBytes(sections) {
  const r = new Reader(find(sections, SEC.memory).body);
  if (r.u32() !== 1) throw new Error("expected exactly one memory");
  return r.limits().min * 65536;
}

function countImportedGlobals(sections) {
  const sec = find(sections, SEC.import);
  if (!sec) return 0;
  const r = new Reader(sec.body);
  let globals = 0;
  for (let n = r.u32(); n > 0; n--) {
    r.name(); r.name();
    const kind = r.byte();
    if (kind === 0) r.u32();
    else if (kind === 1) { r.byte(); r.limits(); }
    else if (kind === 2) r.limits();
    else if (kind === 3) { r.byte(); r.byte(); globals++; }
    else throw new Error(`unsupported import kind ${kind}`);
  }
  return globals;
}

const VALTYPE = { 0x7f: "i32", 0x7e: "i64", 0x7d: "f32", 0x7c: "f64" };

// Defined globals as [{index, type, mutable}], index in the module's global index space.
export function listGlobals(sections) {
  const sec = find(sections, SEC.global);
  if (!sec) return [];
  const base = countImportedGlobals(sections);
  const r = new Reader(sec.body);
  const globals = [];
  const count = r.u32();
  for (let i = 0; i < count; i++) {
    const rawStart = r.pos;
    const type = VALTYPE[r.byte()];
    const mutable = r.byte() === 1;
    if (!type) throw new Error("unsupported global type");
    const op = r.byte();
    if (op === 0x41 || op === 0x42 || op === 0x23) r.skipLeb();
    else if (op === 0x43) r.pos += 4;
    else if (op === 0x44) r.pos += 8;
    else throw new Error(`unsupported global init opcode 0x${op.toString(16)}`);
    if (r.byte() !== 0x0b) throw new Error("unsupported global init expression");
    globals.push({ index: base + i, type, mutable, raw: sec.body.subarray(rawStart, r.pos) });
  }
  return globals;
}

export const globalExportName = (index) => `__snap_g${index}`;

// Returns a module that additionally exports every mutable global so the host can read it.
export function exportMutableGlobals(buf) {
  const sections = parseSections(buf);
  const sec = find(sections, SEC.export);
  const r = new Reader(sec.body);
  const count = r.u32();
  const rest = sec.body.subarray(r.pos);
  const added = listGlobals(sections).filter((g) => g.mutable).map((g) => {
    const name = Buffer.from(globalExportName(g.index));
    return Buffer.concat([uleb(name.length), name, Buffer.from([3]), uleb(g.index)]);
  });
  sec.body = Buffer.concat([uleb(count + added.length), rest, ...added]);
  return assemble(buf, sections);
}

function globalSection(sections, values) {
  const parts = [];
  const globals = listGlobals(sections);
  for (const g of globals) {
    const v = values.get(g.index);
    if (g.mutable && v === undefined) throw new Error(`no captured value for global ${g.index}`);
    if (!g.mutable) { parts.push(g.raw); continue; }
    const head = Buffer.from([Object.keys(VALTYPE).find((k) => VALTYPE[k] === g.type) | 0, 1]);
    let init;
    if (g.type === "i32") init = Buffer.concat([Buffer.from([0x41]), sleb(v | 0)]);
    else if (g.type === "i64") init = Buffer.concat([Buffer.from([0x42]), sleb(BigInt.asIntN(64, BigInt(v)))]);
    else if (g.type === "f32") { init = Buffer.alloc(5); init[0] = 0x43; init.writeFloatLE(v, 1); }
    else { init = Buffer.alloc(9); init[0] = 0x44; init.writeDoubleLE(v, 1); }
    parts.push(Buffer.concat([head, init, Buffer.from([0x0b])]));
  }
  return Buffer.concat([uleb(parts.length), ...parts]);
}

function assertAllDataActive(sections) {
  const sec = find(sections, SEC.data);
  if (!sec) return;
  const r = new Reader(sec.body);
  for (let n = r.u32(); n > 0; n--) {
    if (r.byte() !== 0) throw new Error("passive or multi-memory data segments are not supported");
    if (r.byte() !== 0x41) throw new Error("non-constant data offset");
    r.skipLeb();
    r.byte();
    const size = r.u32();
    r.pos += size;
  }
}

// Non-zero runs of `memory` as [start, end) pairs, merging runs separated by fewer than `gap` zero bytes.
export function nonZeroRuns(memory, gap) {
  const words = new BigUint64Array(memory.buffer, memory.byteOffset, memory.byteLength >> 3);
  const runs = [];
  let start = -1, lastNonZero = -1;
  for (let i = 0; i < words.length; i++) {
    if (words[i] === 0n) continue;
    const at = i * 8;
    if (start >= 0 && at - lastNonZero > gap) { runs.push([start, lastNonZero + 8]); start = -1; }
    if (start < 0) start = at;
    lastNonZero = at;
  }
  if (start >= 0) runs.push([start, lastNonZero + 8]);
  return runs;
}

const MAX_SEGMENTS = 90000; // V8 rejects modules with more than 100,000

// Bake captured memory and mutable-global values into `buf` so instantiation alone restores the state.
export function bakeSnapshot(buf, memory, globalValues) {
  const sections = parseSections(buf);
  if (find(sections, SEC.start)) throw new Error("start section present");
  assertAllDataActive(sections);

  const memSec = find(sections, SEC.memory);
  const mr = new Reader(memSec.body);
  if (mr.u32() !== 1) throw new Error("expected exactly one memory");
  const lim = mr.limits();
  const pages = memory.byteLength / 65536;
  memSec.body = Buffer.concat([uleb(1), Buffer.from([lim.flags]), uleb(pages), ...(lim.max === undefined ? [] : [uleb(Math.max(lim.max, pages))])]);

  find(sections, SEC.global).body = globalSection(sections, globalValues);

  let gap = 32, runs;
  do { runs = nonZeroRuns(memory, gap); gap *= 4; } while (runs.length > MAX_SEGMENTS);
  const parts = [uleb(runs.length)];
  let dataBytes = 0;
  for (const [start, end] of runs) {
    parts.push(Buffer.from([0x00, 0x41]), sleb(start | 0), Buffer.from([0x0b]), uleb(end - start), memory.subarray(start, end));
    dataBytes += end - start;
  }
  find(sections, SEC.data).body = Buffer.concat(parts);
  const dc = find(sections, SEC.dataCount);
  if (dc) dc.body = uleb(runs.length);

  return { wasm: assemble(buf, sections), segments: runs.length, dataBytes, pages };
}
