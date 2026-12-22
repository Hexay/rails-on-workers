# Live updates: Action Cable on Durable Object WebSockets

`turbo_stream_from`, `broadcast_*_to` and channels work as in any Rails app, but Action Cable's own server is not
used: it needs threads, and its open connections would keep the Durable Object running all day.

- `src/cable.mjs` accepts sockets at `/cable` with the WebSocket Hibernation API. Each socket carries its state
  (a few request headers, and the streams of each subscription) as its attachment, so it survives hibernation.
- `ruby/durable_cable.rb` handles one event at a time: it rebuilds the connection from that state, runs Rails' own
  connection and channel code, and returns what to send and the new state.
- Broadcasts go through `ruby/action_cable/subscription_adapter/durable.rb` to the host, which sends to every
  socket subscribed to the stream. Everything runs in one object, so no pub/sub service is involved.

## Signing out

`ActionCable.server.remote_connections.where(...).disconnect` works. The demo app identifies connections by
session and calls it when a `Session` is destroyed, so signing out affects one device and deleting an account
affects all of them. The pages reconnect as visitors.

## Pings

Rails normally pings each client every 3 seconds and clients reconnect after 6 seconds of silence. Here the client
pings instead, and the runtime answers without waking the object. `ruby/javascript/durable_cable.js` makes that change
in the browser. `WorkerEnvironment` adds it to the import map of any app that has `application` and
`@hotwired/turbo-rails` in it. An app that bundles its JavaScript has to make the same change itself, or its pages
reconnect every few seconds.

## Differences from Rails

- `connect` runs again for every event, so its identifiers are always current.
- Instance variables set in `subscribed` are gone by the next event. Recompute them from `params`.
- `stream_from` with a block or coder, and `periodically`, raise `NotImplementedError`.
- Turbo's refresh debouncing is off, since it waits on a thread.
- A socket's state is limited to 16 KiB; one that exceeds it is closed.
