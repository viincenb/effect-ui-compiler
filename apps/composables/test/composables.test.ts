import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import NotesList, { messages as NotesListMessage } from "../gen/NotesList.ui.ts"
import Editor from "../gen/Editor.ui.ts"
import Store from "../gen/Store.ui.ts"

const button = (name: string) => HtmlLocator.role("button", { name })

it.effect("story: a composable's state and messages sit in the host, prefixed by instance", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(NotesList, {})
    assert.deepStrictEqual(s.model, { search: "", notes_page: 1, archive_page: 1, filters_open: false })
    s.send(NotesListMessage.notes_ClickedNext())
    s.send(NotesListMessage.archive_ClickedNext())
    s.send(NotesListMessage.archive_ClickedNext())
    assert.strictEqual(s.model.notes_page, 2)
    assert.strictEqual(s.model.archive_page, 3)
    // the host's message calls the composable's action
    s.send(NotesListMessage.UpdatedSearch({ value: "note 1" }))
    assert.strictEqual(s.model.notes_page, 1)
  })
)

it.layer(TestHost.layer(), { buildPerTest: true })("composables at runtime", (it) => {
  it.effect("two pagination instances page independently", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(NotesList, {})
      yield* play.expect(Locator.text("Page 1 of 3")).toExist()
      yield* play.click(button("Next notes"))
      yield* play.click(button("Next notes"))
      yield* play.click(button("Next notes")) // stays on the last page
      yield* play.expect(Locator.text("Page 3 of 3")).toExist()
      yield* play.expect(Locator.text("Archive page 1 of 4")).toExist()
      yield* play.click(button("Next archive page"))
      yield* play.expect(Locator.text("Archive page 2 of 4")).toExist()
      yield* play.expect(Locator.text("Page 3 of 3")).toExist()
    })
  )

  it.effect("the host's messages call composable actions", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(NotesList, {})
      yield* play.click(button("Next notes"))
      yield* play.click(button("Filters"))
      yield* play.type(HtmlLocator.label("Search"), "note")
      yield* play.expect(Locator.text("Page 1 of 3")).toExist()
      yield* play.click(button("Clear"))
      yield* play.expect(HtmlLocator.role("search")).toBeAbsent()
    })
  )

  it.effect("an effect composable: autosave two seconds after the last edit", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Editor, {})
      yield* play.type(HtmlLocator.label("Draft"), "Hello")
      yield* play.expect(HtmlLocator.role("status")).toHaveText("Unsaved changes")
      yield* TestClock.adjust("1 second")
      yield* play.type(HtmlLocator.label("Draft"), "Hello there")
      yield* TestClock.adjust("1999 millis")
      yield* play.expect(HtmlLocator.role("status")).toHaveText("Unsaved changes")
      yield* TestClock.adjust("1 millis")
      yield* play.expect(HtmlLocator.role("status")).toHaveText("All changes saved")
    })
  )

  it.effect("a context composable reads and sends to the nearest Provider", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Store, {})
      yield* play.click(button("Buy"))
      yield* play.click(button("Buy"))
      yield* play.expect(Locator.text("2 in cart")).toExist()
    })
  )
})
