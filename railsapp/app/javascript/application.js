import { cable } from "@hotwired/turbo-rails"
import { shrinkChosenImage } from "shrink_image"

document.addEventListener("change", ({ target }) => {
  if (target.matches("input[type=file][data-max-bytes]")) shrinkChosenImage(target)
})

// The server sends no pings, so that it can hibernate; the client asks for one instead. See docs/cable.md
const consumer = await cable.getConsumer()
consumer.connection.monitor.constructor.staleThreshold = 60
setInterval(() => consumer.send({ command: "ping" }), 25_000)
