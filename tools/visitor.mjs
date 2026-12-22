// A site visitor with a cookie jar, for tools/app-check.mjs and tools/browser-check.mjs.
// A File among the fields makes the form multipart, as in a browser.
function encode(fields) {
  if (!Object.values(fields).some((value) => value instanceof File)) return new URLSearchParams(fields);
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}

export function visitor(base) {
  const cookies = new Map();

  const cookie = () => [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");

  async function send(path, form) {
    const headers = { cookie: cookie() };
    const init = form ? { method: "POST", body: encode(form) } : {};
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

  return { send, submit, cookie };
}

export const accountForm = (email, password, confirmation = password) =>
  ({ "user[email_address]": email, "user[password]": password, "user[password_confirmation]": confirmation });
