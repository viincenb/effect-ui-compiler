import { Schema } from "effect"
import { composable, message, state } from "@effect/ui-sfc"

export const useDisclosure = composable((initiallyOpen: boolean) => {
  let open = state(Schema.Boolean, initiallyOpen)
  const Toggled = message(() => {
    open = !open
  })
  function close() {
    open = false
  }
  return { open, Toggled, close }
})
