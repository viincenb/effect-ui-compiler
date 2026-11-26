/** Runtime checks for the compiled SFCs, on Effect UI's own TestHost. */
import { Html, HtmlServer } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Disclosure } from "../gen/kit/Disclosure.ts"
import CartProvider from "../gen/CartProvider.ui.ts"
import CartCount from "../gen/CartCount.ui.ts"
import AddToCart from "../gen/AddToCart.ui.ts"
import Counter from "../gen/Counter.ui.ts"
import Details from "../gen/Details.ui.ts"
import Feed from "../gen/Feed.ui.ts"
import Page from "../gen/Page.ui.ts"
import Shop from "../gen/Shop.ui.ts"
import { Analytics } from "../gen/services.ts"

// Hand-written builder twins, for an HTML comparison.
const ShopB = Html.component({ name: "Shop", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => CartProvider(h, { view: () => h.main(CartCount(h, {}), AddToCart(h, {})) })
})
const DetailsB = Html.component({ name: "Details", model: Schema.Null, message: Schema.Never }).make({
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

const status = HtmlLocator.role("status")
const button = (name: string) => HtmlLocator.role("button", { name })

// Live clock: server rendering waits on real time to settle, which the TestClock
// it.effect provides would never advance.
const sameHtml = (a: any, b: any) =>
  Effect.gen(function* () {
    const x = yield* HtmlServer.renderToHtml(a, {})
    const y = yield* HtmlServer.renderToHtml(b, {})
    assert.isAbove(x.html.length, 20)
    assert.strictEqual(x.html, y.html)
  }).pipe(Effect.provide(TestHost.layer())) as Effect.Effect<void>

const tracked: Array<string> = []
const AnalyticsTest = Layer.succeed(Analytics, { track: (name) => Effect.sync(() => void tracked.push(name)) })

describe("same HTML as builders", () => {
  it.live("Shop (Provider)", () => sameHtml(Shop, ShopB))
  it.live("Details (headless parts)", () => sameHtml(Details, DetailsB))
})

it.layer(Layer.mergeAll(TestHost.layer(), AnalyticsTest), { buildPerTest: true })("compiled SFCs at runtime", (it) => {
  it.effect("Counter: props, messages with payloads, Command + isRunning, Subscription start/stop", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Counter, { label: "Likes", step: 2 })
      yield* play.click(button("Increment Likes"))
      yield* play.expect(Locator.tag("output")).toHaveText("2")
      yield* play.click(button("Decrement Likes"))
      yield* play.click(button("Decrement Likes"))
      yield* play.expect(Locator.tag("output")).toHaveText("-2")
      yield* play.click(button("Reset in 1 second"))
      yield* play.expect(button("Resetting")).toExist()
      yield* TestClock.adjust("1 second")
      yield* play.expect(Locator.tag("output")).toHaveText("0")
      yield* play.click(button("Auto-count"))
      yield* TestClock.adjust("3 seconds")
      yield* play.expect(Locator.tag("output")).toHaveText("3")
      yield* play.click(button("Stop"))
      yield* TestClock.adjust("3 seconds")
      yield* play.expect(Locator.tag("output")).toHaveText("3")
    })
  )

  it.effect("Page: keyed children, child event -> parent message, input payload, early return", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Page, {})
      yield* play.expect(HtmlLocator.role("button", { name: /^Increment/ })).toHaveCount(2)
      yield* play.click(button("Increment Stars"))
      yield* play.expect(Locator.text("Last change: 1")).toExist()
      yield* play.click(button("Add counter"))
      yield* play.expect(HtmlLocator.role("button", { name: /^Increment/ })).toHaveCount(2)
      yield* play.type(HtmlLocator.label("New counter"), "Hearts")
      yield* play.click(button("Add counter"))
      yield* play.expect(HtmlLocator.role("button", { name: /^Increment/ })).toHaveCount(3)
      yield* play.expect(Locator.text("Hearts")).toExist()
      yield* play.click(button("Hide counter"))
      yield* play.expect(HtmlLocator.role("button", { name: /^Increment/ })).toBeAbsent()
    })
  )

  it.effect("Shop: Provider + reads + send", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Shop, {})
      yield* play.click(button("Add to cart"))
      yield* play.click(button("Add to cart"))
      yield* play.expect(Locator.text("2 in cart")).toExist()
    })
  )

  it.effect("Details: interop with a builder headless component", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Details, {})
      yield* play.expect(Locator.text("Arrives in 3 days.")).toBeAbsent()
      yield* play.click(button("Shipping"))
      yield* play.expect(Locator.text("Arrives in 3 days.")).toExist()
    })
  )

  it.effect("Feed: service Command runs through provided Layers; child event reaches parent", () =>
    Effect.gen(function* () {
      tracked.length = 0
      const play = yield* HtmlPlay.make(Feed, {})
      yield* play.click(button("Like post a"))
      yield* play.expect(status).toHaveText("1 likes")
      assert.deepStrictEqual(tracked, ["liked a"])
    })
  )
})
