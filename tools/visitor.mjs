// A site visitor with a cookie jar, for tools/app-check.mjs and tools/browser-check.mjs.
// A File among the fields makes the form multipart, as in a browser. An array sends its field once per element.
function encode(fields) {
  const entries = Object.entries(fields).flatMap(([name, value]) => [value].flat().map((one) => [name, one]));
  if (!entries.some(([, value]) => value instanceof File)) return new URLSearchParams(entries);
  const form = new FormData();
  for (const [name, value] of entries) form.append(name, value);
  return form;
}

export function visitor(base) {
  const cookies = new Map();

  const cookie = () => [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");

  let csrfToken = "";
  let memory = null;

  // Like the page's JavaScript would: any method, with the CSRF token of the last page seen.
  const script = (method, path, fields = {}, accept = "text/vnd.turbo-stream.html") =>
    send(path, fields, { method, headers: { accept, "x-csrf-token": csrfToken } });

  async function send(path, form, { method = "POST", headers: extra = {} } = {}) {
    const headers = { cookie: cookie(), ...extra };
    const init = form ? { method, body: encode(form) } : {};
    const res = await fetch(base + path, { ...init, headers, redirect: "manual" });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
      if (value) cookies.set(name, value); else cookies.delete(name);
    }
    memory = res.headers.get("x-wasm-mib") ?? memory;
    const location = res.headers.get("location");
    const bytes = Buffer.from(await res.arrayBuffer());
    const html = bytes.toString();
    csrfToken = html.match(/<meta name="csrf-token" content="([^"]*)"/)?.[1] ?? csrfToken;
    return { status: res.status, location: location && new URL(location, base).pathname, headers: res.headers, bytes, html };
  }

  // Submit the form whose action is `action` as found on `page`; Rails gives each form its own CSRF token.
  async function submit(page, action, fields = {}) {
    const { html } = await send(page);
    const form = [...html.matchAll(/<form[^>]*action="([^"]*)"[^>]*>(.*?)<\/form>/gs)].find((m) => m[1].replace(base, "") === action);
    if (!form) return { status: `no form for ${action} on ${page}`, html };
    const hidden = [...form[2].matchAll(/<input[^>]*type="hidden"[^>]*>/g)]
      .map(([tag]) => [tag.match(/name="([^"]*)"/)?.[1], tag.match(/value="([^"]*)"/)?.[1] ?? ""]);
    return send(action, { ...Object.fromEntries(hidden), ...fields });
  }

  return { send, submit, script, cookie, memory: () => memory }; // MiB of Ruby's memory at the last reply
}

export const accountForm = (email, password, confirmation = password) =>
  ({ "user[email_address]": email, "user[password]": password, "user[password_confirmation]": confirmation });
