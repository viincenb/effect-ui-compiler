import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import type { Note } from "../gen/fixtures/domain/Note.ts"
import { Notes } from "../gen/fixtures/notes/services/Notes.ts"
import Page from "../gen/Page.ui.ts"

const seed: ReadonlyArray<Note> = [
  { id: "n1", title: "Shopping list", body: "Milk" },
  { id: "n2", title: "Shopping cart", body: "Oats" },
  { id: "n3", title: "Holiday plans", body: "Sea" }
]

const calls: Array<string> = []

// The memory Notes, with 100 ms of latency on every read so loading is visible.
const SlowNotes = Layer.effect(
  Notes,
  Effect.gen(function* () {
    const memory = yield* Notes
    const slow = <A, E>(name: string, effect: Effect.Effect<A, E>) =>
      Effect.sync(() => void calls.push(name)).pipe(Effect.andThen(Effect.sleep("100 millis")), Effect.andThen(effect))
    return Notes.of({
      list: slow("list", memory.list),
      get: (id) => slow(`get ${id}`, memory.get(id)),
      save: (note) => memory.save(note),
      search: (search) => slow(`search ${search.q}`, memory.search(search))
    })
  })
).pipe(Layer.provide(Notes.layerMemory(seed)))

const button = (name: string) => HtmlLocator.role("button", { name })

it.layer(Layer.mergeAll(TestHost.layer(), SlowNotes), { buildPerTest: true })("function* components", (it) => {
  it.effect("suspends, shows the parent's pending, then the dependent fetch, then the view", () =>
    Effect.gen(function* () {
      calls.length = 0
      const play = yield* HtmlPlay.make(Page, { id: "n1" })
      yield* play.expect(Locator.text("Loading note…")).toExist()
      yield* play.expect(Locator.text("Loading dashboard…")).toExist()
      yield* TestClock.adjust("100 millis")
      // the note is in; its dependent search started only now
      yield* play.expect(Locator.text("Loading note…")).toExist()
      assert.include(calls, "search Shopping")
      yield* TestClock.adjust("100 millis")
      yield* play.expect(HtmlLocator.role("heading", { name: "Shopping list" })).toExist()
      yield* play.expect(Locator.text("Shopping cart")).toExist() // related, from the dependent query
      yield* play.expect(Locator.text("Signed in as Ada")).toExist() // context from SessionProvider
      yield* play.expect(Locator.text("Pinned: Shopping list")).toExist() // Effect.all, in parallel
      yield* play.expect(Locator.text("3 notes")).toExist()
      // the search waited for the note; the note and the list didn't wait for each other
      assert.isBelow(calls.indexOf("list"), calls.indexOf("search Shopping"))
    })
  )

  it.effect("a failure reaches the parent as a typed event; a locally caught one doesn't", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Page, { id: "missing" })
      yield* TestClock.adjust("100 millis")
      yield* play.expect(HtmlLocator.role("alert")).toHaveText(/^NoteNotFound/)
      // NoteTitle caught NoteNotFound itself
      yield* play.expect(HtmlLocator.role("heading", { name: "Missing note" })).toExist()
    })
  )

  it.effect("a message runs a plain Command through Command.match", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Page, { id: "n1" })
      yield* TestClock.adjust("200 millis")
      yield* play.click(button("Rename"))
      yield* play.expect(HtmlLocator.role("status")).toHaveText("Renamed to Shopping list!")
    })
  )
})
