// App entry points: mounting checks that every service is provided.
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import Feed from "./Feed.ui.ts"
import Misplaced from "./Misplaced.ui.ts"
import { Analytics } from "./services.ts"

const el = document.body

// OK: Feed provides Track.layer, and Analytics is provided here.
Layer.launch(BrowserHost.mount(Feed, {}, el).pipe(Layer.provide(Analytics.layerConsole))).pipe(Effect.runFork)

// ERROR: Track.layer still needs Analytics.
Layer.launch(BrowserHost.mount(Feed, {}, el)).pipe(Effect.runFork)

// ERROR: a CartCount outside any CartProvider.
Layer.launch(BrowserHost.mount(Misplaced, {}, el)).pipe(Effect.runFork)
