import { component, message, send } from "@effect/ui-sfc"
import CartProvider, { messages as cart } from "./CartProvider.ui.tsx"

export default component("AddToCart", () => {
  const ClickedAdd = message(() => {
    send(CartProvider, cart.RequestedAddItem())
  })
  return <button onClick={ClickedAdd}>Add to cart</button>
})
