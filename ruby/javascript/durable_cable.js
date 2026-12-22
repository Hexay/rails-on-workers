// Takes the place of the app's entry point in its import map, see WorkerEnvironment.apply_cable_client.
import "durable_cable/application"
import { cable } from "@hotwired/turbo-rails"

// The server sends no pings, so that it can hibernate; the client asks for one instead. See docs/cable.md
cable.getConsumer().then((consumer) => {
  consumer.connection.monitor.constructor.staleThreshold = 60
  setInterval(() => consumer.send({ command: "ping" }), 25_000)
})
