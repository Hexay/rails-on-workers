import { cable } from "@hotwired/turbo-rails"

// The server sends no pings, so that it can hibernate; the client asks for one instead. See docs/cable.md
const consumer = await cable.getConsumer()
consumer.connection.monitor.constructor.staleThreshold = 60
setInterval(() => consumer.send({ command: "ping" }), 25_000)
