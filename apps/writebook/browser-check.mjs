// Edit a page in headless Chromium while someone else saves it, and check that Writebook shows who is editing.
// Run check.mjs first, with the same password. usage: ADMIN_PASSWORD=... node apps/writebook/browser-check.mjs base-url
import { openBrowser, sleep } from "../../tools/browser.mjs";
import { visitor } from "../../tools/visitor.mjs";

const base = process.argv[2];
const QUIET_MS = 14000;
let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}${got === want ? "" : `: ${got} (want ${want})`}`);
};

const admin = visitor(base);
await admin.submit("/session/new", "/session", { email_address: "ada@example.com", password: process.env.ADMIN_PASSWORD });
const created = await admin.submit("/books/new", "/books", { "book[title]": "Shared", "book[everyone_access]": "0" });
const book = created.location.split("/")[1];
await admin.script("POST", `/books/${book}/pages`, { "leaf[title]": "Draft", "page[body]": "First *words*" });
const leaf = (await admin.send(created.location)).html.match(/\/shared\/(\d+)\/draft/)[1];
const save = (body) => admin.script("PATCH", `/books/${book}/pages/${leaf}`, { "page[body]": body });

const browser = await openBrowser();
try {
  for (const pair of admin.cookie().split("; ")) {
    const at = pair.indexOf("=");
    await browser.command("Network.setCookie", { url: base, name: pair.slice(0, at), value: pair.slice(at + 1) });
  }
  await browser.command("Page.navigate", { url: `${base}/books/${book}/pages/${leaf}/edit` });
  check("the editor opens with the text", await browser.until('document.querySelector("house-md")?.textContent.includes("First")'), true);
  check("the page subscribes", await browser.until('!!document.querySelector("turbo-cable-stream-source[connected]")'), true);
  await browser.evaluate(`new MutationObserver((changes) => { for (const { addedNodes } of changes) for (const node of addedNodes)
    if (node.classList?.contains("being-edited-by")) window.notices = (window.notices ?? 0) + 1 }).observe(document.body, { childList: true, subtree: true })`);
  await save("Second words");
  check("a notice names the other editor", await browser.until("window.notices === 1"), true);
  await sleep(QUIET_MS);
  await save("Third words");
  check("again after a quiet spell", await browser.until("window.notices === 2"), true);
  check("over one socket", browser.socketsOpened(), 1);
  check("no script errors", browser.scriptErrors(), "");
} finally {
  await browser.close();
  await admin.script("DELETE", `/books/${book}`, {}, "text/html");
}
process.exit(failures ? 1 : 0);
