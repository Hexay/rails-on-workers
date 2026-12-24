// JSON that can hold bytes, which SQLite returns as an ArrayBuffer in a Worker and as a Uint8Array in Node.
const isBytes = (value) => value instanceof ArrayBuffer || value instanceof Uint8Array;

export const encode = (value, toBase64) => JSON.stringify(value, function (key, plain) {
  const original = this[key]; // Buffer has a toJSON of its own, which has already run on `plain`
  return isBytes(original) ? { base64: toBase64(new Uint8Array(original)) } : plain;
});

// Rows are arrays of plain values, so an object with only this key is always bytes.
export const decode = (text, fromBase64) => JSON.parse(text, (_, value) =>
  value && typeof value === "object" && typeof value.base64 === "string" ? fromBase64(value.base64) : value);
