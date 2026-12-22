import { cable } from "@hotwired/turbo-rails"

// The server cuts off large uploads without a readable error, so say it before sending.
document.addEventListener("change", ({ target }) => {
  const limit = Number(target.dataset.maxBytes)
  if (!limit) return
  target.setCustomValidity(target.files[0]?.size > limit ? `Choose a file of at most ${limit / 2 ** 20} MB.` : "")
  target.reportValidity()
})

// The server sends no pings, so that it can hibernate; the client asks for one instead. See docs/cable.md
const consumer = await cable.getConsumer()
consumer.connection.monitor.constructor.staleThreshold = 60
setInterval(() => consumer.send({ command: "ping" }), 25_000)
