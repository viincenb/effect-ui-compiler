// The browser entry: each demo mounts in its own element. Mounting checks
// every service is provided: Feed's Track.layer needs Analytics.
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import Details from "./Details.ui.ts"
import Feed from "./Feed.ui.ts"
import Page from "./Page.ui.ts"
import Shop from "./Shop.ui.ts"
import { Analytics } from "./services.ts"

const el = (id: string) => document.getElementById(id)!

const Main = Layer.mergeAll(
  BrowserHost.mount(Page, {}, el("page")),
  BrowserHost.mount(Shop, {}, el("shop")),
  BrowserHost.mount(Details, {}, el("details")),
  BrowserHost.mount(Feed, {}, el("feed")).pipe(Layer.provide(Analytics.layerConsole))
)

Layer.launch(Main).pipe(Effect.runFork)
