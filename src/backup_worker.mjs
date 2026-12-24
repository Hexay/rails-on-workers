import { decode, encode } from "./backup_json.mjs";

// The temporary Worker that tools/backup.sh reaches an app's database through. It exists only while the tool runs, under
// a random name, and answers only to the token made for that run.
const digest = async (text) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toHex();

// the header tells the tool that the answer is ours, not Cloudflare's page for an address that is not known everywhere yet
const reply = (value, status) =>
  new Response(encode(value, (bytes) => bytes.toBase64()), { status, headers: { "x-backup": "1", "content-type": "application/json" } });

export default {
  async fetch(request, env) {
    const allowed = env.BACKUP_TOKEN &&
      await digest(request.headers.get("authorization") ?? "") === await digest(`Bearer ${env.BACKUP_TOKEN}`);
    if (!allowed) return reply({ error: "not allowed" }, 403);
    const { method, args } = decode(await request.text(), (text) => Uint8Array.fromBase64(text));
    try {
      const app = env.RAILS.get(env.RAILS.idFromName("main"));
      return reply({ result: await app.backup(method, args) ?? null }, 200);
    } catch (e) {
      return reply({ error: String(e?.message ?? e) }, 500);
    }
  },
};
