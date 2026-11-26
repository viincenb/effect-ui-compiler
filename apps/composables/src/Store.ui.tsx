import { component } from "@effect/ui-sfc"
import CartProvider from "./CartProvider.ui.tsx"
import CartBadge from "./CartBadge.ui.tsx"
import BuyButton from "./BuyButton.ui.tsx"

export default component("Store", () => (
  <CartProvider>
    <main>
      <CartBadge />
      <BuyButton />
    </main>
  </CartProvider>
))
