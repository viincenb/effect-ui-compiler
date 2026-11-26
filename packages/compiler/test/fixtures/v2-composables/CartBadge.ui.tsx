import { component } from "@effect/ui-sfc"
import { useCart } from "./useCart.use.tsx"

export default component("CartBadge", () => {
  const cart = useCart()
  return <output>{`${cart.count} in cart`}</output>
})
