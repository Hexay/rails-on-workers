// Open a post in headless Chromium and check that a comment made elsewhere appears without a reload, over one
// socket that outlives Action Cable's usual 6 s without pings. Then post a photo.
// Needs Chromium: set CHROME or install Playwright's.
// usage: node tools/browser-check.mjs BASE_URL
import { spawn } from "node:child_process";
import { globSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { checkPhoto } from "./photo-check.mjs";
import { accountForm, visitor } from "./visitor.mjs";

const base = process.argv[2];
const QUIET_MS = 14000;
const chrome = process.env.CHROME ?? globSync(`${homedir()}/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell`).at(-1);
if (!chrome) { console.log("FAIL no Chromium found"); process.exit(1); }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}${got === want ? "" : ` (want ${want})`}`);
};

// Start Chromium and attach to a blank page over its DevTools protocol.
async function openBrowser() {
  const profile = mkdtempSync(join(tmpdir(), "browser-check-"));
  // Ubuntu denies Chromium its sandbox without root; acceptable because only our own page is opened
  const child = spawn(chrome, ["--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const port = await new Promise((resolve, reject) => {
    let log = "";
    child.stderr.on("data", (d) => { log += d; const m = log.match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) resolve(m[1]); });
    child.on("exit", () => reject(new Error(`Chromium exited: ${log.slice(-500)}`)));
  });
  const [target] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => { ws.onopen = resolve; });
  const pending = new Map();
  const events = [];
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) pending.get(message.id)(message.result); else events.push(message);
  };
  let id = 0;
  const command = (method, params = {}) => new Promise((resolve) => { pending.set(++id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => (await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
  const until = async (expression, ms = 10000) => {
    for (const start = Date.now(); Date.now() - start < ms; await sleep(100)) if (await evaluate(expression)) return true;
    return false;
  };
  const close = async () => {
    const exited = new Promise((resolve) => child.on("exit", resolve));
    child.kill();
    await exited;
    rmSync(profile, { recursive: true, force: true });
  };
  return { command, evaluate, until, events, close };
}

const browser = await openBrowser();
const { send, submit } = visitor(base);
const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const [email, password] = [`browser-${id}@example.com`, crypto.randomUUID()];
await submit("/registration/new", "/registration", accountForm(email, password));
await submit("/posts", "/posts", { "post[title]": `browser-${id}`, "post[body]": "hi" });
const path = (await send("/posts")).html.match(new RegExp(`href="(/posts/\\d+)">browser-${id}<`))?.[1];
let photoPath;
try {
  for (const domain of ["Runtime", "Network", "Page"]) await browser.command(`${domain}.enable`);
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
  check("sockets opened", browser.events.filter((e) => e.method === "Network.webSocketCreated").length, 1);
  photoPath = await checkPhoto({ browser, check, base, email, password, title: `photo-${id}` });
  const errors = browser.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails.exception?.description);
  check("script errors", errors.join("; "), "");
} finally {
  await browser.close();
  for (const post of [path, photoPath]) if (post) await submit("/posts", post);
  await submit("/posts", "/registration");
}
process.exit(failures ? 1 : 0);
