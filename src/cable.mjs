// Action Cable on hibernating Durable Object WebSockets. The Ruby side is ruby/durable_cable.rb; see docs/cable.md.
// Each socket carries its own state as its attachment: {request, internal, subscriptions: {identifier: [stream]}},
// where `internal` is the stream on which Rails tells it to disconnect, or null.
const PROTOCOL = "actioncable-v1-json";
// what `connect` and request logging can need; the attachment is limited to 16 KiB
const KEPT_HEADERS = ["cookie", "host", "origin", "user-agent", "cf-connecting-ip"];

// `run(event)` executes one event in Ruby and returns {transmit, closed, internal, subscriptions}.
export class Cable {
  constructor(ctx, run) {
    this.ctx = ctx;
    this.run = run;
    // answered by the runtime without waking the object; the client half is railsapp/app/javascript/application.js
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"command":"ping"}', '{"type":"ping"}'));
  }

  open({ url, headers }) {
    if (!(headers.get("sec-websocket-protocol") ?? "").split(/,\s*/).includes(PROTOCOL)) {
      return new Response("Unsupported WebSocket protocol", { status: 400 });
    }
    const kept = Object.fromEntries(KEPT_HEADERS.filter((name) => headers.has(name)).map((name) => [name, headers.get(name)]));
    const request = { method: "GET", url, headers: kept };
    const result = this.run({ event: "open", request, subscriptions: {} });
    // refused before Rails greeted it, which means the origin is not allowed
    if (result.closed && !result.transmit.length) return new Response("Forbidden", { status: 403 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    this.#apply(server, request, result);
    return new Response(null, { status: 101, webSocket: client, headers: { "sec-websocket-protocol": PROTOCOL } });
  }

  message(ws, data) {
    const { request, subscriptions } = ws.deserializeAttachment();
    this.#apply(ws, request, this.run({ event: "message", request, subscriptions, data }));
  }

  close(ws) {
    const { request, subscriptions } = ws.deserializeAttachment();
    this.run({ event: "close", request, subscriptions });
  }

  // Called by Ruby in the middle of its work, so it must only touch sockets.
  broadcast(stream, message) {
    for (const ws of this.ctx.getWebSockets()) {
      const { internal, subscriptions } = ws.deserializeAttachment() ?? {};
      if (internal === stream) this.#disconnect(ws, JSON.parse(message));
      for (const [identifier, streams] of Object.entries(subscriptions ?? {})) {
        if (streams.includes(stream)) this.#send(ws, JSON.stringify({ identifier, message: JSON.parse(message) }));
      }
    }
  }

  // `disconnect` is the only message Rails sends to a connection's internal stream
  #disconnect(ws, { reconnect = true }) {
    this.#send(ws, JSON.stringify({ type: "disconnect", reason: "remote", reconnect }));
    ws.close(1000);
  }

  #apply(ws, request, { transmit, closed, internal, subscriptions }) {
    try {
      ws.serializeAttachment({ request, internal, subscriptions });
    } catch (e) {
      console.error("cable state is too large", String(e));
      ws.close(1009, "too much state");
      return;
    }
    for (const text of transmit) this.#send(ws, text);
    if (closed) ws.close(1000);
  }

  #send(ws, text) {
    // a socket can be closing while it is still listed
    try { ws.send(text); } catch (e) { console.error("cable send failed", String(e)); }
  }
}
