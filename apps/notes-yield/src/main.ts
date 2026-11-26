// The browser entry: Page provides its queries' and Command's Layers and leaves
// Notes to the app, here the in-memory one.
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Notes } from "./fixtures/notes/services/Notes.ts"
import Page from "./Page.ui.ts"

const seed = [
  { id: "n1", title: "Shopping list", body: "Milk" },
  { id: "n2", title: "Shopping cart", body: "Oats" },
  { id: "n3", title: "Holiday plans", body: "Sea" }
]

const Main = BrowserHost.mount(Page, { id: "n1" }, document.getElementById("app")!).pipe(
  Layer.provide(Notes.layerMemory(seed))
)

Layer.launch(Main).pipe(Effect.runFork)
