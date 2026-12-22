import "@hotwired/turbo-rails"
import { shrinkChosenImage } from "shrink_image"

document.addEventListener("change", ({ target }) => {
  if (target.matches("input[type=file][data-max-bytes]")) shrinkChosenImage(target)
})
