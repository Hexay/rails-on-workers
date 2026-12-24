// Close what a new Redmine leaves open: the administrator's well-known password, and registration by anyone.
// Safe to repeat. usage: ADMIN_PASSWORD=... node apps/redmine/secure.mjs base-url
import { visitor } from "../../tools/visitor.mjs";

const signIn = async (who, password) =>
  (await who.submit("/login", "/login", { username: "admin", password })).status === 302;

// Signs `admin`, a visitor, in with `password`, after making it the administrator's. Throws unless all of it worked.
export async function secure(base, admin, password) {
  if (await signIn(admin, "admin")) {
    const changed = await admin.submit("/my/password", "/my/password",
      { password: "admin", new_password: password, new_password_confirmation: password });
    if (changed.location !== "/my/account") throw new Error(`the password was not changed: ${changed.status}`);
  } else if (!await signIn(admin, password)) {
    throw new Error("neither the well-known password nor yours is accepted; someone else may have changed it");
  }
  const refused = await visitor(base).submit("/login", "/login", { username: "admin", password: "admin" });
  if (refused.status !== 200) throw new Error(`the well-known password still answers ${refused.status}`);

  await admin.send("/settings?tab=authentication"); // for its CSRF token
  await admin.script("POST", "/settings/edit?tab=authentication", { "settings[self_registration]": "0" }, "text/html");
  const register = await visitor(base).send("/account/register");
  if (register.location !== "/") throw new Error(`registration is still open: ${register.status} ${register.location}`);
}

if (process.argv[1] === import.meta.filename) {
  if (!process.env.ADMIN_PASSWORD) throw new Error("set ADMIN_PASSWORD");
  await secure(process.argv[2], visitor(process.argv[2]), process.env.ADMIN_PASSWORD);
  console.log("the well-known password is gone, and registration is closed");
}
