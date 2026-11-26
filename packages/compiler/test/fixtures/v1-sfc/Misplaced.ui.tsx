import { component } from "@effect/ui-sfc"
import CartProvider from "./CartProvider.ui.tsx"
import CartCount from "./CartCount.ui.tsx"

// The reader sits outside its Provider.
export default component("Misplaced", () => (
  <main>
    <CartCount />
    <CartProvider>
      <p>empty</p>
    </CartProvider>
  </main>
))
