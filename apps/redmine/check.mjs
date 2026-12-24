// Use a Redmine the way its owner would, from the first sign-in on. usage: node apps/redmine/check.mjs base-url
// It gives the administrator the password $ADMIN_PASSWORD, so never run it against someone else's Redmine.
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
const id = `p${Date.now().toString(36)}`;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const signIn = (who, attempt) => who.submit("/login", "/login", { username: "admin", password: attempt });

check("a stranger sees the start page", (await stranger.send("/")).html, /Redmine/);
check("a stranger cannot administer it", (await stranger.send("/admin")).location, "/login");
if ((await signIn(admin, "admin")).status === 302) {
  const changed = await admin.submit("/my/password", "/my/password",
    { password: "admin", new_password: password, new_password_confirmation: password });
  check("replace the well-known password", changed.location, "/my/account");
} else {
  check("sign in to the Redmine of an earlier run", (await signIn(admin, password)).status, 302);
}
check("the well-known password is refused", (await signIn(stranger, "admin")).status, 200);

if (/action="\/admin\/default_configuration/.test((await admin.send("/admin")).html)) {
  check("load the default configuration", (await admin.submit("/admin", "/admin/default_configuration", { lang: "en" })).status, 302);
}

const project = `/projects/${id}`;
const created = await admin.submit("/projects/new", "/projects", {
  "project[name]": `Garden ${id}`, "project[identifier]": id, "project[is_public]": "0", "project[tracker_ids][]": ["1", "2"],
  "project[enabled_module_names][]": ["issue_tracking", "time_tracking", "news", "documents", "files", "wiki", "boards", "calendar", "gantt"],
});
check("create a project", created.location, `${project}/settings`);
check("a stranger cannot see it", (await stranger.send(project)).location, "/login");

const description = "Water **daily**\n\n```ruby\nputs :hello\n```\n\n<script>alert(1)</script><img src=x onerror=\"alert(2)\">\n\n[x](javascript:alert(3))";
const issue = await admin.submit(`${project}/issues/new`, `${project}/issues`, {
  "issue[tracker_id]": "1", "issue[subject]": "Tomatoes wilt", "issue[description]": description, "issue[status_id]": "1",
  "issue[priority_id]": "2", "attachments[1][file]": new File([png], "leaf.png", { type: "image/png" }), "attachments[1][description]": "A leaf",
});
check("report an issue with a file", issue.location, /^\/issues\/\d+$/);
const page = (await admin.send(issue.location)).html;
check("Markdown is rendered", page, /<strong>daily<\/strong>/);
check("code is highlighted", page, /class="ruby syntaxhl"[^>]*>.*<span class="nb">puts/s);
check("scripts are removed", /<script>alert\(1\)/.test(page), false);
check("event handlers are removed", /<img[^>]*onerror/.test(page), false);
check("javascript: links are removed", /href="javascript:alert/.test(page), false);
const attachment = page.match(/\/attachments\/download\/\d+\/leaf\.png/)?.[0];
check("the file survives storage", Buffer.compare((await admin.send(attachment)).bytes, png), 0);
check("a stranger cannot fetch it", (await stranger.send(attachment)).location, "/login");

const reply = await admin.submit(`${issue.location}/edit`, issue.location, { "issue[notes]": "Added *shade*", "issue[status_id]": "2", "issue[done_ratio]": "50" });
check("answer the issue", reply.location, issue.location);
check("the answer is in its history", (await admin.send(issue.location)).html, /Added <em>shade<\/em>/);
check("issue as PDF", (await admin.send(`${issue.location}.pdf`)).html, /^%PDF-/);
check("issues as CSV", (await admin.send(`${project}/issues.csv`)).html, /Tomatoes wilt/);
check("search", (await admin.send("/search?q=tomatoes")).html, /<span class="highlight token-0">Tomatoes<\/span> wilt/);
check("Gantt chart", (await admin.send(`${project}/issues/gantt`)).html, /Tomatoes wilt/);
check("calendar", (await admin.send(`${project}/issues/calendar`)).status, 200);
check("activity", (await admin.send(`${project}/activity`)).html, /Tomatoes wilt/);

const wiki = `${project}/wiki/Wiki`;
check("write a wiki page", (await admin.submit(wiki, wiki, { "content[text]": `# Plan\n\nSee ${"#"}${issue.location.split("/")[2]}` })).location, wiki);
check("the wiki links to the issue", (await admin.send(wiki)).html, /<a [^>]*title="[^"]*Tomatoes wilt[^"]*"[^>]*>#\d+<\/a>/);

const speak = async (language) => (await admin.submit("/my/account", "/my/account", { "user[language]": language })).location;
check("switch to German", await speak("de"), "/my/account");
check("pages are in German", (await admin.send("/projects")).html, /Projekte/);
check("switch back", await speak("en"), "/my/account");

check("delete the issue", (await admin.submit(issue.location, issue.location, { _method: "delete" })).status, 302);
check("its file is gone", (await admin.send(attachment)).status, 404);
check("sign out", (await admin.script("POST", "/logout", {}, "text/html")).location, "/");
check("signed out", (await admin.send("/my/page")).location, "/login");

console.log(failures ? `${failures} checks failed` : "all checks passed");
process.exit(failures ? 1 : 0);
