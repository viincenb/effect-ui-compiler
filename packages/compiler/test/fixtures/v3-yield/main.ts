import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import Page from "./Page.ui.ts"
import { Notes } from "./fixtures/notes/services/Notes.ts"

// OK: every service below Page is provided.
Layer.launch(BrowserHost.mount(Page, { id: "n1" }, document.body).pipe(Layer.provide(Notes.layerMemory([])))).pipe(Effect.runFork)

// ERROR: the queries' and RenameNote's Layers need Notes.
Layer.launch(BrowserHost.mount(Page, { id: "n1" }, document.body)).pipe(Effect.runFork)
