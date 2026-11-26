import { component, message } from "@effect/ui-sfc"
import { useCart } from "./useCart.use.tsx"

export default component("BuyButton", () => {
  const cart = useCart()
  const ClickedBuy = message(() => {
    cart.add()
  })
  return <button onClick={ClickedBuy}>Buy</button>
})
