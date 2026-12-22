// Use a new, empty Writebook the way its first visitors would. usage: node apps/writebook/check.mjs base-url
// It creates the administrator, ada@example.com with $ADMIN_PASSWORD, so never run it against someone else's Writebook.
import { randomBytes } from "node:crypto";
import { visitor } from "../../tools/visitor.mjs";

const base = process.argv[2];
const admin = visitor(base);
const stranger = visitor(base);
let failures = 0;
let memory = "";
const check = (name, got, want) => {
  const ok = want instanceof RegExp ? want.test(got) : got === want;
  failures += !ok;
  if (admin.memory() !== memory) console.log(`     Ruby memory ${memory = admin.memory()} MiB`);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${String(got).slice(0, 300)} (want ${want})`}`);
};
const password = process.env.ADMIN_PASSWORD ?? randomBytes(12).toString("hex");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const signIn = (attempt) => admin.submit("/session/new", "/session", { email_address: "ada@example.com", password: attempt });

if ((await admin.send("/first_run")).status === 200) {
  check("an empty Writebook asks to be set up", (await admin.send("/")).location, "/session/new");
  const setup = await admin.submit("/first_run", "/first_run",
    { "user[name]": "Ada", "user[email_address]": "ada@example.com", "user[password]": password });
  check("create the administrator", `${setup.status} ${setup.location}`, "302 /");
} else {
  check("sign in to the Writebook of an earlier run", (await signIn(password)).status, 302);
}
check("setup cannot run twice", (await stranger.send("/first_run")).location, "/");

const library = await admin.send("/");
check("the manual was written", library.html, /The Writebook Manual/);
const manual = "/1/the-writebook-manual";
const manualPage = await admin.send(manual);
const firstPage = manualPage.html.match(new RegExp(`href="(?:https?://[^/"]+)?(${manual}/\\d+/[^"?]+)"`))?.[1];
const chapter = await admin.send(firstPage);
check("a chapter renders", chapter.status, 200);

const created = await admin.submit("/books/new", "/books", { "book[title]": "Field Notes", "book[author]": "Ada", "book[everyone_access]": "0", "book[cover]": new File([png], "cover.png", { type: "image/png" }) });
check("create a book with a cover", created.location, /^\/\d+\/field-notes$/);
const book = created.location.split("/")[1];
const cover = (await admin.send(created.location)).html.match(/src="(?:https?:\/\/[^/"]+)?(\/rails\/active_storage\/[^"]+)"/)?.[1];
const coverHop = await admin.send(cover);
const coverFile = await admin.send(coverHop.location);
check("the cover survives storage", Buffer.compare(coverFile.bytes, png), 0);
check("the cover's type", coverFile.headers.get("content-type"), "image/png");
const range = async (bytes) => { const part = await admin.send(coverHop.location, undefined, { headers: { range: `bytes=${bytes}` } }); return `${part.status} ${part.html}`; };
check("part of the cover", await range("1-3"), "206 PNG");
check("a part past its end", await range("5000-"), "416 ");

const body = `# Hedgehogs\n\nRunning **quickly** at dusk.\n\n\`\`\`ruby\nputs 1\n\`\`\`\n\n<script>alert(1)</script><img src=x onerror="alert(2)"><a href="javascript:alert(3)">link</a><div data-controller="evil">box</div>\n`;
check("write a page", (await admin.script("POST", `/books/${book}/pages`, { "leaf[title]": "Animals", "page[body]": body })).status, 200);
const toc = await admin.send(created.location);
const leaf = toc.html.match(new RegExp(`${created.location}/(\\d+)/animals`))?.[1];
const pagePath = `${created.location}/${leaf}/animals`;
const page = (await admin.send(pagePath)).html;
const content = page.match(/<main.*<\/main>/s)?.[0] ?? page;
check("Markdown is rendered", content, /<strong>quickly<\/strong>/);
check("code is highlighted", content, /class="highlight/);
check("scripts are removed", /<script>alert\(1\)/.test(content), false);
check("event handlers are removed", /onerror/.test(content), false);
check("javascript: links are removed", /href="javascript:/.test(content), false);
check("foreign data attributes are removed", /data-controller="evil"/.test(content), false);
check("harmless parts of the same HTML stay", content, /<img src="x"/);

const search = async (who, q) => (await who.script("POST", `/books/${book}/search`, { search: q }, "text/html")).html;
check("search finds a stemmed word", await search(admin, "run"), /<mark>Running<\/mark>/i);
check("search misses", await search(admin, "zebra"), /No matches/);
check("search survives odd syntax", (await admin.script("POST", `/books/${book}/search`, { search: '"AND (' }, "text/html")).status, 200);

const editor = await admin.send(`/books/${book}/pages/${leaf}/edit`);
const uploads = editor.html.match(/data-uploads-url="([^"]+)"/)?.[1].replaceAll("&amp;", "&");
const upload = await admin.script("POST", uploads?.replace(/^https?:\/\/[^/]+/, ""), { file: new File([png], "dot.png", { type: "image/png" }) }, "application/json");
check("upload an image into a page", upload.status, 201);
const imagePath = upload.status === 201 ? JSON.parse(upload.html).fileUrl : "/none";
check("the upload is served", Buffer.compare((await admin.send((await admin.send(imagePath)).location ?? "/")).bytes, png), 0);

check("edit the page", (await admin.script("PATCH", `/books/${book}/pages/${leaf}`, { "page[body]": "Now about zebras." })).status, 200);
check("the edit shows", (await admin.send(pagePath)).html, /about zebras/);
check("search follows the edit", await search(admin, "zebra"), /<mark>zebras<\/mark>/);
check("search forgets the old text", await search(admin, "quickly"), /No matches/);

check("a stranger cannot read the book", (await stranger.send(created.location)).status, 404);
check("a stranger cannot fetch its cover", (await stranger.send(coverHop.location)).status, 404);
check("a stranger cannot fetch its uploads", (await stranger.send(imagePath)).status, 404);
check("a stranger cannot write", (await stranger.script("POST", `/books/${book}/pages`)).status, /^(302|422)$/);
const published = await admin.submit(`/books/${book}/publication`, `/books/${book}/publication`, { "book[published]": "1" });
check("publish it", published.status, 302);
check("now a stranger can read it", (await stranger.send(pagePath)).html, /about zebras/);
check("and fetch its cover", (await stranger.send(coverHop.location)).status, 200);

check("sign out", (await admin.script("DELETE", "/session")).status, 302);
check("wrong password", (await signIn("wrong")).status, 401);
check("sign in again", (await signIn(password)).status, 302);
check("delete the book", (await admin.script("DELETE", `/books/${book}`, {}, "text/html")).status, 302);
check("the VM never restarted", (await admin.send("/")).headers.get("x-vm-restarts"), "0");
process.exit(failures ? 1 : 0);
