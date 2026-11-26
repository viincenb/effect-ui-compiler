import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { render, type RequirementsOf } from "@effect-ui-sfc/jsx-runtime/jsx-runtime"
import { Disclosure } from "./Disclosure.ts"
import { CartMessage, CartProvider } from "./CartProvider.ts"

// Headless: the child's view is a render-prop; parts attach with `use`.
export const Details = Html.component({ name: "Details", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    render(h, { Disclosure }, ({ Disclosure }) => (
      <Disclosure>
        {(disclosure) => (
          <section class="details">
            <button use={disclosure.trigger}>Shipping</button>
            {disclosure.isOpen && <div use={disclosure.panel}>Arrives in 3 days.</div>}
            {/* EXPECT ERROR: the trigger part targets a <button> */}
            <div use={disclosure.trigger}>wrong tag</div>
          </section>
        )}
      </Disclosure>
    ))
})

// Provider + reader, as in the launch article's Shop.
const CartCount = Html.component({ name: "CartCount", model: Schema.Null, message: Schema.Never, reads: { cart: CartProvider } }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => <output>{`${h.reads.cart.count} in cart`}</output>
})
const AddMessage = UiSchema.TaggedEnum({ ClickedAdd: {} })
const AddToCart = Html.component({ name: "AddToCart", model: Schema.Null, message: AddMessage }).make({
  init: () => null,
  update: { ClickedAdd: ($) => $.send(CartProvider, CartMessage.RequestedAddItem()) },
  view: () => <button onClick={AddMessage.ClickedAdd()}>Add to cart</button>
})

export const ShopBuilder = Html.component({ name: "Shop", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => CartProvider(h, { view: () => h.main(CartCount(h, {}), AddToCart(h, {})) })
})
export const ShopJsx = Html.component({ name: "Shop", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    render(h, { CartProvider, CartCount, AddToCart }, ({ CartProvider, CartCount, AddToCart }) => (
      <CartProvider>
        {() => (
          <main>
            <CartCount />
            <AddToCart />
          </main>
        )}
      </CartProvider>
    ))
})
type RB = RequirementsOf<typeof ShopBuilder>
type RJ = RequirementsOf<typeof ShopJsx>
export const rb: [RB] extends [never] ? "builder: none" : ["builder", RB] = "builder: none"
export const rj: [RJ] extends [never] ? "jsx: none" : ["jsx", RJ] = "jsx: none"

// Blind spot: a reader rendered OUTSIDE its Provider. The builder API rejects
// this at compile time; the JSX version compiles.
export const MisplacedBuilder = Html.component({ name: "Misplaced", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => h.main(CartCount(h, {}), CartProvider(h, { view: () => h.p("empty") }))
})
export const MisplacedJsx = Html.component({ name: "Misplaced", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    render(h, { CartProvider, CartCount }, ({ CartProvider, CartCount }) => (
      <main>
        <CartCount />
        <CartProvider>{() => <p>empty</p>}</CartProvider>
      </main>
    ))
})
type RMB = RequirementsOf<typeof MisplacedBuilder>
type RMJ = RequirementsOf<typeof MisplacedJsx>
export const rmb: [RMB] extends [never] ? "builder: none" : ["builder requires", RMB] = "builder: none"
export const rmj: [RMJ] extends [never] ? "jsx: none" : ["jsx requires", RMJ] = "jsx: none"
