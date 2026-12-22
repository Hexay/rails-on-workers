// Post and view full-size images repeatedly, to see whether the real isolate survives it. Cleans up after itself.
// usage: node tools/upload-stress.mjs BASE_URL [uploads]
import { randomBytes } from "node:crypto";
import { accountForm, visitor } from "./visitor.mjs";

const [base, uploads = "15"] = process.argv.slice(2);
const id = `stress-${Date.now()}`;
const { send, submit } = visitor(base);
const gif = Buffer.concat([Buffer.from("GIF89a"), randomBytes(2 * 2 ** 20 - 6)]);
const state = async () => {
  const { headers } = await fetch(`${base}/up`);
  return `${headers.get("x-wasm-mib")} MiB, ${headers.get("x-vm-restarts")} restarts, isolate request ${headers.get("x-isolate-request")}`;
};
let failures = 0;
const times = { upload: [], view: [] };
const timed = async (list, work) => { const t = performance.now(); const result = await work(); list.push(performance.now() - t); return result; };
const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1].toFixed(0);

await submit("/registration/new", "/registration", accountForm(`${id}@example.com`, crypto.randomUUID()));
console.log(`before: ${await state()}`);
for (let i = 0; i < Number(uploads); i++) {
  const title = `${id}-${i}`;
  const { status } = await timed(times.upload, () => submit("/posts", "/posts", { "post[title]": title, "post[image]": new File([gif], "a.gif", { type: "image/gif" }) }));
  const path = (await send("/posts")).html.match(new RegExp(`href="(/posts/\\d+)">${title}<`))?.[1];
  const src = path && (await send(path)).html.match(/<img[^>]*src="([^"]*)"/)?.[1];
  const intact = src && Buffer.compare(Buffer.from(await timed(times.view, async () => (await fetch(new URL(src, base))).arrayBuffer())), gif) === 0;
  if (status !== 302 || !intact) { failures++; console.log(`FAIL upload ${i}: ${status}, intact ${intact}`); }
  if (path) await submit("/posts", path);
}
console.log(`after:  ${await state()}`);
console.log(`${uploads} uploads, ${failures} failed; median upload ${median(times.upload)} ms (with its form page), view ${median(times.view)} ms`);
await submit("/posts", "/registration");
process.exit(failures ? 1 : 0);
