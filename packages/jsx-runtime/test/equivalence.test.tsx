/**
 * The TSX layer produces the same markup as the builder API, and behaves the
 * same under Effect UI's own test host.
 */
import { UiSchema } from "@effect/ui"
import { Locator, TestHost } from "@effect/ui/testing"
import { Html, HtmlServer } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { render } from "@effect-ui-sfc/jsx-runtime/jsx-runtime"
import { Disclosure } from "./cases/Disclosure.ts"
import { CartMessage, CartProvider } from "./cases/CartProvider.ts"

// --- Counter + Page --------------------------------------------------------

const CounterMessage = UiSchema.TaggedEnum({ ClickedDecrement: {}, ClickedIncrement: {} })
const counterDef = {
  name: "Counter",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.Struct({ count: Schema.Number }),
  message: CounterMessage
} as const
const counterUpdate = {
  ClickedDecrement: ($: any) => ({ count: $.model.count - 1 }),
  ClickedIncrement: ($: any) => ({ count: $.model.count + 1 })
}

const CounterB = Html.component(counterDef).make({
  init: () => ({ count: 0 }),
  update: counterUpdate,
  view: (h, model) =>
    h.div
      .class("counter")
      .children(
        h.span.class("counter-label").children(h.props.label),
        h.button
          .class("counter-button")
          .attr("aria-label", "Decrement")
          .on("click", CounterMessage.ClickedDecrement())
          .children("-"),
        h.output.class("counter-value").children(String(model.count)),
        h.button
          .class("counter-button")
          .attr("aria-label", "Increment")
          .on("click", CounterMessage.ClickedIncrement())
          .children("+")
      )
})

const CounterJ = Html.component(counterDef).make({
  init: () => ({ count: 0 }),
  update: counterUpdate,
  view: (h, model) => (
    <h.div class="counter">
      <h.span class="counter-label">{h.props.label}</h.span>
      <h.button class="counter-button" aria-label="Decrement" onClick={CounterMessage.ClickedDecrement()}>
        -
      </h.button>
      <h.output class="counter-value">{String(model.count)}</h.output>
      <h.button class="counter-button" aria-label="Increment" onClick={CounterMessage.ClickedIncrement()}>
        +
      </h.button>
    </h.div>
  )
})

const PageMessage = UiSchema.TaggedEnum({ ClickedToggleCounter: {} })
const pageDef = {
  name: "Page",
  model: Schema.Struct({ isCounterShown: Schema.Boolean }),
  message: PageMessage
} as const
const pageUpdate = { ClickedToggleCounter: ($: any) => ({ isCounterShown: !$.model.isCounterShown }) }

const PageB = Html.component(pageDef).make({
  init: () => ({ isCounterShown: true }),
  update: pageUpdate,
  view: (h, model) =>
    h.div
      .class("counter-page")
      .children(
        h.button
          .on("click", PageMessage.ClickedToggleCounter())
          .children(model.isCounterShown ? "Hide counter" : "Show counter"),
        model.isCounterShown && CounterB(h, { props: { label: "Likes" } })
      )
})

const PageJ = Html.component(pageDef).make({
  init: () => ({ isCounterShown: true }),
  update: pageUpdate,
  view: (h, model) =>
    render(h, { Counter: CounterJ }, ({ Counter }) => (
      <div class="counter-page">
        <h.button onClick={PageMessage.ClickedToggleCounter()}>
          {model.isCounterShown ? "Hide counter" : "Show counter"}
        </h.button>
        {model.isCounterShown && <Counter label="Likes" />}
      </div>
    ))
})

// --- Headless parts ----------------------------------------------------------

const detailsDef = { name: "Details", model: Schema.Null, message: Schema.Never } as const

const DetailsB = Html.component(detailsDef).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    Disclosure(h, {
      view: (disclosure) =>
        h.section
          .class("details")
          .children(
            disclosure.trigger(h.button).children("Shipping"),
            disclosure.isOpen && disclosure.panel(h.div).children("Arrives in 3 days.")
          )
    })
})

const DetailsJ = Html.component(detailsDef).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    render(h, { Disclosure }, ({ Disclosure }) => (
      <Disclosure>
        {(disclosure) => (
          <section class="details">
            <button use={disclosure.trigger}>Shipping</button>
            {disclosure.isOpen && <div use={disclosure.panel}>Arrives in 3 days.</div>}
          </section>
        )}
      </Disclosure>
    ))
})

// --- Provider ------------------------------------------------------------------

const CartCount = Html.component({
  name: "CartCount",
  model: Schema.Null,
  message: Schema.Never,
  reads: { cart: CartProvider }
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => <output>{`${h.reads.cart.count} in cart`}</output>
})
const AddMessage = UiSchema.TaggedEnum({ ClickedAdd: {} })
const AddToCart = Html.component({ name: "AddToCart", model: Schema.Null, message: AddMessage }).make({
  init: () => null,
  update: { ClickedAdd: ($) => $.send(CartProvider, CartMessage.RequestedAddItem()) },
  view: (h) => <h.button onClick={AddMessage.ClickedAdd()}>Add to cart</h.button>
})
const shopDef = { name: "Shop", model: Schema.Null, message: Schema.Never } as const
const ShopB = Html.component(shopDef).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => CartProvider(h, { view: () => h.main(CartCount(h, {}), AddToCart(h, {})) })
})
const ShopJ = Html.component(shopDef).make({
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

// --- checks ----------------------------------------------------------------

// Live clock: server rendering waits on real time to settle, which the TestClock
// it.effect provides would never advance.
const sameHtml = (a: any, b: any) =>
  Effect.gen(function* () {
    const x = yield* HtmlServer.renderToHtml(a, {})
    const y = yield* HtmlServer.renderToHtml(b, {})
    assert.isAbove(x.html.length, 20)
    assert.strictEqual(y.html, x.html)
  }).pipe(Effect.provide(TestHost.layer())) as Effect.Effect<void>

describe("TSX produces the builder's HTML", () => {
  it.live("Counter", () => sameHtml(CounterB, CounterJ))
  it.live("Page with child", () => sameHtml(PageB, PageJ))
  it.live("Headless Disclosure", () => sameHtml(DetailsB, DetailsJ))
  it.live("Provider Shop", () => sameHtml(ShopB, ShopJ))
})

it.layer(TestHost.layer(), { buildPerTest: true })("TSX behaves like the builder", (it) => {
  it.effect("Page/Counter: child Model, unmount, remount", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(PageJ, {})
      yield* play.click(HtmlLocator.role("button", { name: "Increment" }))
      yield* play.click(HtmlLocator.role("button", { name: "Increment" }))
      yield* play.expect(HtmlLocator.role("status")).toHaveText("2")
      yield* play.click(HtmlLocator.role("button", { name: "Hide counter" }))
      yield* play.expect(HtmlLocator.role("status")).toBeAbsent()
      yield* play.click(HtmlLocator.role("button", { name: "Show counter" }))
      yield* play.expect(HtmlLocator.role("status")).toHaveText("0")
    })
  )
  it.effect("headless Disclosure parts", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DetailsJ, {})
      yield* play.expect(Locator.text("Arrives in 3 days.")).toBeAbsent()
      yield* play.click(HtmlLocator.role("button", { name: "Shipping" }))
      yield* play.expect(Locator.text("Arrives in 3 days.")).toExist()
    })
  )
  it.effect("Provider + reader + sender", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ShopJ, {})
      yield* play.click(HtmlLocator.role("button", { name: "Add to cart" }))
      yield* play.click(HtmlLocator.role("button", { name: "Add to cart" }))
      yield* play.expect(HtmlLocator.role("status")).toHaveText("2 in cart")
    })
  )
})
