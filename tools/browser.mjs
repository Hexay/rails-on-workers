// Drive headless Chromium over its DevTools protocol, for the browser checks.
// Needs Chromium: set CHROME or install Playwright's.
import { spawn } from "node:child_process";
import { globSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Start Chromium and attach to a blank page. `events` collects what the page reports.
export async function openBrowser() {
  const chrome = process.env.CHROME ?? globSync(`${homedir()}/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell`).at(-1);
  if (!chrome) throw new Error("no Chromium found");
  const profile = mkdtempSync(join(tmpdir(), "browser-check-"));
  // Ubuntu denies Chromium its sandbox without root; acceptable because only our own page is opened
  const child = spawn(chrome, ["--headless", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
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
    // Chromium's other processes may still be writing there
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  };
  for (const domain of ["Runtime", "Network", "Page"]) await command(`${domain}.enable`);
  const socketsOpened = () => events.filter((e) => e.method === "Network.webSocketCreated").length;
  const scriptErrors = () => events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails.exception?.description).join("; ");
  return { command, evaluate, until, events, socketsOpened, scriptErrors, close };
}
