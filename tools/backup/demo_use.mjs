// Leave something in the demo's database: an account and a post with an image. usage: node tools/backup/demo_use.mjs base-url
import { randomBytes } from "node:crypto";
import { accountForm, visitor } from "../visitor.mjs";

const user = visitor(process.argv[2]);
const name = randomBytes(6).toString("hex");
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(1.8 * 2 ** 20)]);
const signedUp = await user.submit("/registration/new", "/registration", accountForm(`${name}@example.com`, "a long password"));
const posted = await user.submit("/posts", "/posts",
  { "post[title]": `Post ${name}`, "post[body]": "é", "post[image]": new File([png], "a.png", { type: "image/png" }) });
if (signedUp.status !== 302 || posted.status !== 302) throw new Error(`sign-up ${signedUp.status}, post ${posted.status}`);
