// The browser entry: each demo mounts in its own element.
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import Editor from "./Editor.ui.ts"
import NotesList from "./NotesList.ui.ts"
import Store from "./Store.ui.ts"

const el = (id: string) => document.getElementById(id)!

const Main = Layer.mergeAll(
  BrowserHost.mount(NotesList, {}, el("notes")),
  BrowserHost.mount(Editor, {}, el("editor")),
  BrowserHost.mount(Store, {}, el("store"))
)

Layer.launch(Main).pipe(Effect.runFork)
