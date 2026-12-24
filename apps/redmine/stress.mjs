// Whether a Redmine's memory survives what needs most of it: PDFs, uploads close to the size limit, other languages.
// Signs in as check.mjs does, and cleans up. usage: ADMIN_PASSWORD=... node apps/redmine/stress.mjs base-url [rounds]
import { randomBytes } from "node:crypto";
import { visitor } from "../../tools/visitor.mjs";

const [base, rounds = 6] = process.argv.slice(2);
const admin = visitor(base);
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(2.8 * 2 ** 20)]);
const languages = ["de", "ja", "ar", "ru", "fr", "zh", "vi", "es"];

await admin.submit("/login", "/login", { username: "admin", password: process.env.ADMIN_PASSWORD });
const id = `stress${Date.now().toString(36)}`;
const project = `/projects/${id}`;
await admin.submit("/projects/new", "/projects", { "project[name]": id, "project[identifier]": id, "project[is_public]": "0",
  "project[tracker_ids][]": "1", "project[enabled_module_names][]": ["issue_tracking", "wiki"] });

let failures = 0;
let restarts = -1;
let last = Infinity;
let memory = admin.memory();
// A request that ran out of memory fails, and the next one is the first of a new isolate.
const step = async (name, request, ok) => {
  const response = await request;
  const count = Number(response.headers?.get("x-isolate-request"));
  if (count && count < last) restarts++;
  last = count || last;
  if (admin.memory() !== memory) console.log(`     ${memory = admin.memory()} MiB after: ${name}`);
  if (!ok(response)) { failures++; console.log(`FAIL ${name}: ${response.status}`); }
  return response;
};
const succeeds = ({ status }) => status === 200;
const redirects = ({ status }) => status === 302;

for (let round = 0; round < rounds; round++) {
  const code = ["ruby", "python", "java", "html"].map((name) => `\`\`\`${name}\nx = 1\n\`\`\``).join("\n\n");
  const issue = await step("report an issue with a large file", admin.submit(`${project}/issues/new`, `${project}/issues`, {
    "issue[tracker_id]": "1", "issue[subject]": `Round ${round}`, "issue[description]": code, "issue[status_id]": "1",
    "issue[priority_id]": "2", "attachments[1][file]": new File([png], "big.png", { type: "image/png" }) }), redirects);
  if (!issue.location) continue;
  const page = await step("show it", admin.send(issue.location), succeeds);
  const file = page.html.match(/\/attachments\/download\/\d+\/big\.png/)?.[0];
  await step("download the file", admin.send(file ?? "/404"), ({ bytes }) => bytes.equals(png));
  const language = languages[round % languages.length];
  await step(`speak ${language}`, admin.submit("/my/account", "/my/account", { "user[language]": language }), redirects);
  await step(`PDF in ${language}`, admin.send(`${issue.location}.pdf`), ({ html }) => html.startsWith("%PDF-"));
  await step(`list as PDF in ${language}`, admin.send(`${project}/issues.pdf`), ({ html }) => html.startsWith("%PDF-"));
  await step("delete the issue", admin.submit(issue.location, issue.location, { _method: "delete" }), redirects);
  console.log(`round ${round + 1}: ${admin.memory()} MiB, ${restarts} restarts so far`);
}
await admin.submit("/my/account", "/my/account", { "user[language]": "en" });
await admin.script("DELETE", project, { confirm: id }, "text/html");
console.log(`${failures} failures, ${restarts} restarts`);
process.exit(failures ? 1 : 0);
