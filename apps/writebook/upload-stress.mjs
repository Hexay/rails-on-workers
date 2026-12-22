// Whether a Writebook's memory survives uploads close to the size limit. Signs in as check.mjs does, and cleans up.
// usage: ADMIN_PASSWORD=... node apps/writebook/upload-stress.mjs base-url [uploads]
import { randomBytes } from "node:crypto";
import { visitor } from "../../tools/visitor.mjs";

const [base, uploads = 10] = process.argv.slice(2);
const admin = visitor(base);
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(2.8 * 2 ** 20)]);

await admin.submit("/session/new", "/session", { email_address: "ada@example.com", password: process.env.ADMIN_PASSWORD });
const created = await admin.submit("/books/new", "/books", { "book[title]": "Stress", "book[everyone_access]": "0" });
const book = created.location.split("/")[1];
await admin.script("POST", `/books/${book}/pages`, { "leaf[title]": "Files", "page[body]": "x" });
const leaf = (await admin.send(created.location)).html.match(/\/stress\/(\d+)\/files/)[1];

let failures = 0;
for (let i = 1; i <= uploads; i++) {
  const editor = (await admin.send(`/books/${book}/pages/${leaf}/edit`)).html;
  const path = editor.match(/data-uploads-url="([^"]+)"/)[1].replaceAll("&amp;", "&").replace(/^https?:\/\/[^/]+/, "");
  const upload = await admin.script("POST", path, { file: new File([png], "big.png", { type: "image/png" }) }, "application/json");
  let served = null;
  if (upload.status === 201) {
    const hop = await admin.send(JSON.parse(upload.html).fileUrl);
    served = Buffer.compare((await admin.send(hop.location)).bytes, png) === 0;
  }
  failures += !served;
  const { headers } = await admin.send("/");
  console.log(`${i}: upload ${upload.status}, served intact ${served}, ${admin.memory()} MiB, request ${headers.get("x-isolate-request")} of this isolate`);
}
await admin.script("DELETE", `/books/${book}`, {}, "text/html");
process.exit(failures ? 1 : 0);
