// Use the app like a visitor would: accounts, posts, comments, and a background job. Cleans up after itself.
// usage: node tools/app-check.mjs BASE_URL
import { connect } from "./cable-client.mjs";
import { accountForm, visitor } from "./visitor.mjs";

const base = process.argv[2];
const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const [email, password, title] = [`check-${id}@example.com`, crypto.randomUUID(), `hello-${id}`];
let failures = 0;

const check = (name, got, want) => {
  const ok = want instanceof RegExp ? want.test(got) : got === want;
  failures += !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${String(got).slice(0, 200)}${ok ? "" : ` (want ${want})`}`);
};

const { send, submit, cookie } = visitor(base);

check("no CSRF token", (await send("/session", { email_address: email, password })).status, 422);
const pageToken = (await send("/session/new")).html.match(/name="csrf-token" content="([^"]*)"/)?.[1];
check("anonymous post needs login", (await send("/posts", { "post[title]": title, authenticity_token: pageToken })).location, "/session/new");
check("short password", (await submit("/registration/new", "/registration", accountForm(email, "x"))).status, 422);
check("sign up", (await submit("/registration/new", "/registration", accountForm(email, password))).location, "/posts");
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

const stream = html.match(/signed-stream-name="([^"]*)"/)?.[1];
check("socket from another site is refused", await connect(base, { origin: "https://evil.example" }), null);
const reader = await connect(base);
check("socket is welcomed", (await reader.wait((m) => m.type === "welcome"))?.type, "welcome");
check("forged stream is rejected", await reader.subscribe(`${stream.slice(0, -4)}0000`), "reject_subscription");
check("stream is confirmed", await reader.subscribe(stream), "confirm_subscription");
reader.send({ command: "ping" });
check("ping is answered", (await reader.wait((m) => m.type === "ping"))?.type, "ping");
check("comment", (await submit(path, `${path}/comments`, { "comment[body]": "a *comment*" })).location, path);
check("comment is shown and counted", /1 comment</.test((await send(path)).html) && (await send(path)).html.includes("<em>comment</em>"), true);
check("reader sees the comment live", !!(await reader.wait((m) => /action="append" target="comments".*<em>comment<\/em>/s.test(m.message))), true);
check("reader sees the count live", !!(await reader.wait((m) => /target="comments_count".*1 comment</s.test(m.message))), true);

const otherDevice = visitor(base);
await otherDevice.submit("/session/new", "/session", { email_address: email, password });
const [mine, other] = await Promise.all([cookie(), otherDevice.cookie()].map((jar) => connect(base, { cookie: jar })));
await Promise.all([mine, other].map((socket) => socket.wait((m) => m.type === "welcome")));
const disconnected = (m) => m.type === "disconnect";
await submit("/posts", "/session");
const notice = await mine.wait(disconnected);
check("sign-out disconnects its socket", `${notice?.reason} ${notice?.reconnect}`, "remote true");
check("another device stays connected", await other.wait(disconnected, 1000), undefined);
check("a visitor stays connected", await reader.wait(disconnected, 1), undefined);
check("sign in again", (await submit("/session/new", "/session", { email_address: email, password })).status, 302);
reader.close();

let counted = false;
for (const start = Date.now(); !counted && Date.now() - start < 15000;) {
  counted = (await send(path)).html.includes("· 4 words");
  if (!counted) await new Promise((r) => setTimeout(r, 250));
}
check("background job counted the words", counted, true);

check("delete post", (await submit("/posts", path)).status, 303);
check("deleted post", (await send(path)).status, 404);
check("delete account", (await submit("/posts", "/registration")).status, 303);
check("deleting the account disconnects its other device", (await other.wait(disconnected))?.type, "disconnect");
check("deleted account cannot sign in", (await submit("/session/new", "/session", { email_address: email, password })).location, "/session/new");
process.exit(failures ? 1 : 0);
