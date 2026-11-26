import { component } from "@effect/ui-sfc"
import CartProvider from "./CartProvider.ui.tsx"
import CartCount from "./CartCount.ui.tsx"
import AddToCart from "./AddToCart.ui.tsx"

export default component("Shop", () => (
  <CartProvider>
    <main>
      <CartCount />
      <AddToCart />
    </main>
  </CartProvider>
))
