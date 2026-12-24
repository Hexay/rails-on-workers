// For tools/backup/check.sh: the app and its backup Worker at one local address.
import backup from "../../src/backup_worker.mjs";
import router from "../../src/router.mjs";

export default {
  fetch: (request, env) => (new URL(request.url).pathname === "/__backup" ? backup : router).fetch(request, env),
};
