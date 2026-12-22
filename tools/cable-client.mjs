// A minimal Action Cable client for tools/app-check.mjs.
const PROTOCOL = "actioncable-v1-json";

// Resolves to a client, or to null if the server refuses the socket.
export function connect(base, { origin = new URL(base).origin, cookie = "" } = {}) {
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/cable`, { protocols: [PROTOCOL], headers: { origin, cookie } });
  const received = [];
  const waiting = [];
  ws.onmessage = ({ data }) => {
    received.push(JSON.parse(data));
    for (const check of [...waiting]) check();
  };
  const client = {
    send: (message) => ws.send(JSON.stringify(message)),
    close: () => ws.close(),
    // the first message that satisfies `match`, or undefined after `ms`
    wait: (match, ms = 10000) => new Promise((resolve) => {
      const finish = (message) => { clearTimeout(timer); waiting.splice(waiting.indexOf(check), 1); resolve(message); };
      const check = () => { const message = received.find(match); if (message) finish(message); };
      const timer = setTimeout(() => finish(undefined), ms);
      waiting.push(check);
      check();
    }),
    subscribe(signedStreamName) {
      const identifier = JSON.stringify({ channel: "Turbo::StreamsChannel", signed_stream_name: signedStreamName });
      client.send({ command: "subscribe", identifier });
      return client.wait((m) => m.identifier === identifier && /subscription$/.test(m.type)).then((m) => m?.type);
    },
  };
  return new Promise((resolve) => {
    ws.onopen = () => resolve(client);
    ws.onerror = () => resolve(null);
  });
}
