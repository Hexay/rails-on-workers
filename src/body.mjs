// A request body is copied several times on its way through Ruby, whose memory never shrinks.
export const MAX_BODY_BYTES = 3 * 2 ** 20;

// Returns the body as a Uint8Array, or null if it is larger than `limit`.
export async function readBody(request, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  // reads to the end even past the limit: a client that is still sending would not see the response
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk); else chunks.length = 0;
  }
  if (size > limit) return null;
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body;
}
