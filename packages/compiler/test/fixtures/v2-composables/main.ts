import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import CartBadge from "./CartBadge.ui.ts"

// ERROR: useCart() needs a CartProvider above it.
Layer.launch(BrowserHost.mount(CartBadge, {}, document.body)).pipe(Effect.runFork)
