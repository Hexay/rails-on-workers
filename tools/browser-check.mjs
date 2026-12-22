// Open a post in headless Chromium and check that a comment made elsewhere appears without a reload, over one
// socket that outlives Action Cable's usual 6 s without pings. Then post a photo.
// usage: node tools/browser-check.mjs BASE_URL
import { openBrowser, sleep } from "./browser.mjs";
import { checkPhoto } from "./photo-check.mjs";
import { accountForm, visitor } from "./visitor.mjs";

const base = process.argv[2];
const QUIET_MS = 14000;
let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}${got === want ? "" : ` (want ${want})`}`);
};

const browser = await openBrowser();
const { send, submit } = visitor(base);
const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const [email, password] = [`browser-${id}@example.com`, crypto.randomUUID()];
await submit("/registration/new", "/registration", accountForm(email, password));
await submit("/posts", "/posts", { "post[title]": `browser-${id}`, "post[body]": "hi" });
const path = (await send("/posts")).html.match(new RegExp(`href="(/posts/\\d+)">browser-${id}<`))?.[1];
let photoPath;
try {
  await browser.command("Page.navigate", { url: base + path });
  check("page subscribes", await browser.until('!!document.querySelector("turbo-cable-stream-source[connected]")'), true);
  await browser.evaluate("window.sameDocument = true");
  await submit(path, `${path}/comments`, { "comment[body]": "live *one*" });
  check("comment appears", await browser.until('document.querySelector("#comments em")?.textContent === "one"'), true);
  await sleep(QUIET_MS);
  await submit(path, `${path}/comments`, { "comment[body]": "live *two*" });
  check("comment appears after a quiet spell", await browser.until('document.querySelectorAll("#comments em").length === 2'), true);
  // it arrives as a separate message after the comment
  check("count is updated", await browser.until('document.querySelector("#comments_count").textContent === "2 comments"'), true);
  check("page was not reloaded", await browser.evaluate("window.sameDocument"), true);
  check("sockets opened", browser.socketsOpened(), 1);
  photoPath = await checkPhoto({ browser, check, base, email, password, title: `photo-${id}` });
  check("script errors", browser.scriptErrors(), "");
} finally {
  await browser.close();
  for (const post of [path, photoPath]) if (post) await submit("/posts", post);
  await submit("/posts", "/registration");
}
process.exit(failures ? 1 : 0);
