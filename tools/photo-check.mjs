// The part of tools/browser-check.mjs that posts a large phone-like photo through the real form.

// Runs in the page: a noisy 3000x2400 JPEG over 2 MB, with EXIF that says "rotate 90 degrees" and holds a marker text.
async function choosePhoto(title) {
  const canvas = new OffscreenCanvas(3000, 2400);
  const context = canvas.getContext("2d");
  const pixels = context.createImageData(3000, 2400);
  for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = i % 4 === 3 ? 255 : Math.random() * 90 + (i >> 18) * 1.4;
  context.putImageData(pixels, 0, 0);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 })).arrayBuffer());
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const exif = [...new TextEncoder().encode("Exif\0\0"), ...tiff, ...new TextEncoder().encode("SECRET-LOCATION")];
  const photo = new File([jpeg.slice(0, 2), new Uint8Array([0xff, 0xe1, 0, exif.length + 2, ...exif]), jpeg.slice(2)], "IMG_1.jpg", { type: "image/jpeg" });
  const input = document.querySelector("input[type=file]");
  const transfer = new DataTransfer();
  transfer.items.add(photo);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  document.querySelector("#post_title").value = title;
  return { size: photo.size, blocked: !input.form.checkValidity() };
}

// Runs in the page of the post: what was stored.
async function inspectImage() {
  const image = document.querySelector("img");
  await image.decode();
  const bytes = await (await fetch(image.src)).arrayBuffer();
  return { size: bytes.byteLength, shape: `${image.naturalWidth}x${image.naturalHeight}`, leaked: new TextDecoder("latin1").decode(bytes).includes("SECRET-LOCATION") };
}

// `browser` is the one from browser-check.mjs. Leaves the post for the caller to delete, and returns its path.
export async function checkPhoto({ browser, check, base, email, password, title }) {
  const open = async (path, ready) => {
    await browser.command("Page.navigate", { url: base + path });
    return browser.until(ready);
  };
  await open("/session/new", 'location.pathname === "/session/new" && !!document.querySelector("#email_address, [name=email_address]")');
  await browser.evaluate(`document.querySelector("[name=email_address]").value = ${JSON.stringify(email)};
    document.querySelector("[name=password]").value = ${JSON.stringify(password)};
    document.querySelector("[name=password]").form.requestSubmit()`);
  // the app allows 10 sign-ins in 3 minutes, and tools/app-check.mjs uses up several
  const outcome = '["Sign out", "Try again later"].find((text) => document.body.textContent.includes(text))';
  await browser.until(`!!${outcome}`);
  check("browser signs in", await browser.evaluate(outcome), "Sign out");
  // the socket opens after application.js has run, but this page has none, so wait for Turbo and its listener
  await open("/posts", '!!window.Turbo && document.readyState === "complete" && !!document.querySelector("input[type=file]")');
  const chosen = await browser.evaluate(`(${choosePhoto})(${JSON.stringify(title)})`);
  check("photo is over the limit", chosen?.size > 2 * 2 ** 20, true);
  check("form waits for the smaller photo", chosen?.blocked, true);
  check("photo is made smaller", await browser.until('document.querySelector("input[type=file]").checkValidity() && document.querySelector("input[type=file]").files[0].size < 2 * 2 ** 20'), true);
  await browser.evaluate('document.querySelector("#post_title").form.requestSubmit()');
  const link = `[...document.querySelectorAll("li a")].find((a) => a.textContent === ${JSON.stringify(title)})?.getAttribute("href")`;
  check("photo is posted", await browser.until(`!!${link}`), true);
  const path = await browser.evaluate(link);
  if (!path) return null;
  await open(path, 'location.pathname.startsWith("/posts/") && !!document.querySelector("img")');
  const stored = await browser.evaluate(`(${inspectImage})()`);
  check("stored photo is upright and scaled", stored?.shape, "1638x2048");
  check("stored photo has no metadata", stored?.leaked, false);
  console.log(`     ${chosen?.size} -> ${stored?.size} bytes`);
  return path;
}
