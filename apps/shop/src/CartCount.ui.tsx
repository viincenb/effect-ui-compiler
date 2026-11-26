import { component, reads } from "@effect/ui-sfc"
import CartProvider from "./CartProvider.ui.tsx"

export default component("CartCount", () => {
  const cart = reads(CartProvider)
  return <output>{`${cart.count} in cart`}</output>
})
