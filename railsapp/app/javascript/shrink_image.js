const SIDES = [2048, 1536, 1024, 640]

// Redraw a photo so that it fits in `limit` bytes. Drawing also leaves out its metadata, such as where it was taken.
async function redraw(file, limit) {
  const bitmap = await createImageBitmap(file)
  // JPEG has no transparency; browsers that cannot write WebP fall back to PNG
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp"
  for (const side of SIDES) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.85))
    if (blob && blob.size <= limit) {
      return new File([blob], file.name.replace(/\.\w+$/, "") + "." + blob.type.split("/")[1], { type: blob.type })
    }
  }
  throw new Error("still too large")
}

// Replace the image chosen in a file field by a smaller one. The form cannot be sent until that is done.
export async function shrinkChosenImage(input) {
  const limit = Number(input.dataset.maxBytes)
  const file = input.files[0]
  input.setCustomValidity("")
  if (!limit || !file) return
  // redrawing would stop an animation
  if (file.type === "image/gif") {
    if (file.size > limit) input.setCustomValidity(`Choose a GIF of at most ${limit / 2 ** 20} MB.`)
    input.reportValidity()
    return
  }
  input.setCustomValidity("The image is still being prepared.")
  let message = ""
  let smaller
  try {
    smaller = await redraw(file, limit)
  } catch {
    message = "This image can't be used. Try another one."
  }
  if (input.files[0] !== file) return // another one was chosen meanwhile
  if (smaller) {
    const transfer = new DataTransfer()
    transfer.items.add(smaller)
    input.files = transfer.files
  }
  input.setCustomValidity(message)
  if (message) input.reportValidity()
}
