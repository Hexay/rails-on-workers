# Live updates: Action Cable on Durable Object WebSockets

`turbo_stream_from`, `broadcast_*_to` and channels work as in any Rails app, but Action Cable's own server is not
used: it needs threads, and its open connections would keep the Durable Object running all day.

- `src/cable.mjs` accepts sockets at `/cable` with the WebSocket Hibernation API. Each socket carries its state
  (a few request headers, and the streams of each subscription) as its attachment, so it survives hibernation.
- `ruby/durable_cable.rb` handles one event at a time: it rebuilds the connection from that state, runs Rails' own
  connection and channel code, and returns what to send and the new state.
- Broadcasts go through `ruby/action_cable/subscription_adapter/durable.rb` to the host, which sends to every
  socket subscribed to the stream. Everything runs in one object, so no pub/sub service is involved.

## Pings

Rails normally pings each client every 3 seconds and clients reconnect after 6 seconds of silence. Here the client
pings instead (`railsapp/app/javascript/application.js`), and the runtime answers without waking the object. An
Action Cable client without that change would reconnect every few seconds.

## Differences from Rails

- `connect` runs again for every event, so someone who has signed out is identified afresh on their next command.
  A socket that only listens is not closed when its user signs out.
- Instance variables set in `subscribed` are gone by the next event. Recompute them from `params`.
- `stream_from` with a block or coder, and `periodically`, raise `NotImplementedError`.
- Remote disconnects (`ActionCable.server.remote_connections`) do nothing.
- Turbo's refresh debouncing is off, since it waits on a thread.
- A socket's state is limited to 16 KiB; one that exceeds it is closed.
