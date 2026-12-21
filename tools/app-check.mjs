// Use the app like a visitor would: accounts, posts, comments, and a background job. Cleans up after itself.
// usage: node tools/app-check.mjs BASE_URL
const base = process.argv[2];
const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const [email, password, title] = [`check-${id}@example.com`, crypto.randomUUID(), `hello-${id}`];
const cookies = new Map();
let failures = 0;

const check = (name, got, want) => {
  const ok = want instanceof RegExp ? want.test(got) : got === want;
  failures += !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${String(got).slice(0, 200)}${ok ? "" : ` (want ${want})`}`);
};

async function send(path, form) {
  const headers = { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") };
  const init = form ? { method: "POST", body: new URLSearchParams(form) } : {};
  const res = await fetch(base + path, { ...init, headers, redirect: "manual" });
  for (const line of res.headers.getSetCookie()) {
    const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
    if (value) cookies.set(name, value); else cookies.delete(name);
  }
  const location = res.headers.get("location");
  return { status: res.status, location: location && new URL(location, base).pathname, html: await res.text() };
}

// Submit the form whose action is `action` as found on `page`; Rails gives each form its own CSRF token.
async function submit(page, action, fields = {}) {
  const { html } = await send(page);
  const form = [...html.matchAll(/<form[^>]*action="([^"]*)"[^>]*>(.*?)<\/form>/gs)].find((m) => m[1] === action);
  if (!form) return { status: `no form for ${action} on ${page}`, html };
  const hidden = [...form[2].matchAll(/<input[^>]*type="hidden"[^>]*>/g)]
    .map(([tag]) => [tag.match(/name="([^"]*)"/)?.[1], tag.match(/value="([^"]*)"/)?.[1] ?? ""]);
  return send(action, { ...Object.fromEntries(hidden), ...fields });
}

const account = (overrides) => ({ "user[email_address]": email, "user[password]": password, "user[password_confirmation]": password, ...overrides });

check("no CSRF token", (await send("/session", { email_address: email, password })).status, 422);
const pageToken = (await send("/session/new")).html.match(/name="csrf-token" content="([^"]*)"/)?.[1];
check("anonymous post needs login", (await send("/posts", { "post[title]": title, authenticity_token: pageToken })).location, "/session/new");
check("short password", (await submit("/registration/new", "/registration", account({ "user[password]": "x", "user[password_confirmation]": "x" }))).status, 422);
check("sign up", (await submit("/registration/new", "/registration", account())).location, "/posts");
check("sign out", (await submit("/posts", "/session")).status, 303);
check("wrong password", (await submit("/session/new", "/session", { email_address: email, password: "wrong" })).location, "/session/new");
check("still signed out", (await send("/posts")).html.includes("Sign out"), false);
check("sign in", (await submit("/session/new", "/session", { email_address: email, password })).status, 302);

const body = "Four **bold** words <script>";
check("create post", (await submit("/posts", "/posts", { "post[title]": title, "post[body]": body })).status, 302);
check("duplicate title", (await submit("/posts", "/posts", { "post[title]": title })).status, 422);
check("blank title", (await submit("/posts", "/posts", { "post[title]": "" })).status, 422);
const path = (await send("/posts")).html.match(new RegExp(`href="(/posts/\\d+)">${title}<`))?.[1];
check("post is listed", path, /^\/posts\/\d+$/);
const { html } = await send(path);
check("markdown is rendered and escaped", html.includes("<strong>bold</strong>") && html.includes("&lt;script&gt;"), true);
check("comment", (await submit(path, `${path}/comments`, { "comment[body]": "a *comment*" })).location, path);
check("comment is shown and counted", /1 comment</.test((await send(path)).html) && (await send(path)).html.includes("<em>comment</em>"), true);

let counted = false;
for (const start = Date.now(); !counted && Date.now() - start < 15000;) {
  counted = (await send(path)).html.includes("· 4 words");
  if (!counted) await new Promise((r) => setTimeout(r, 250));
}
check("background job counted the words", counted, true);

check("delete post", (await submit("/posts", path)).status, 303);
check("deleted post", (await send(path)).status, 404);
check("delete account", (await submit("/posts", "/registration")).status, 303);
check("deleted account cannot sign in", (await submit("/session/new", "/session", { email_address: email, password })).location, "/session/new");
process.exit(failures ? 1 : 0);
