import { composable, reads, send } from "@effect/ui-sfc"
import CartProvider, { messages as cartMessages } from "./CartProvider.ui.tsx"

// A context hook, like useContext: reads the nearest CartProvider and sends to it.
// It compiles to Effect UI's `reads` and `send`, so a component using it outside
// a CartProvider fails to type-check where the app is mounted.
export const useCart = composable(() => {
  const provider = reads(CartProvider)
  function add() {
    send(CartProvider, cartMessages.RequestedAddItem())
  }
  return { count: provider.count, add }
})
