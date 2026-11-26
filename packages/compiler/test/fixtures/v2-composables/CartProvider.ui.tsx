import { component, state, message, share } from "@effect/ui-sfc"

// A Provider: no markup of its own. It shares part of its state with any
// component rendered inside it, and lists the messages they may send it.
export default component("CartProvider", () => {
  let count = state(0)
  const RequestedAddItem = message(() => {
    count++
  })
  share(() => ({ count }), { receives: [RequestedAddItem] })
})
