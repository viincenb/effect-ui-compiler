/**
 * The official ai-docs tests, run against the compiled single-file components.
 * Test bodies are copied from 50_testing.ts, 24_mounts.ts, 25_document-events.ts
 * and 26_forms.ts; only the imports changed. Tests marked "added" are new.
 */
import { Component } from "@effect/ui"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, Scene, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Redacted } from "effect"
import { TestClock } from "effect/testing"
import type { Note } from "../gen/fixtures/domain/Note.ts"
import { Notes } from "../gen/fixtures/notes/services/Notes.ts"
import NoteEditor, {
  events as NoteEditorEvents,
  messages as NoteEditorMessage,
  NoteEditorNoDeps,
  SaveNote
} from "../gen/NoteEditor.ui.ts"
import { NotePageNoDeps } from "../gen/NotePage.ui.ts"
import Snippet from "../gen/Snippet.ui.ts"
import { AttachEditor, Measure } from "../gen/mounts.ts"
import Snake from "../gen/Snake.ui.ts"
import SignupForm, { CreateAccount, messages as SignupFormMessage } from "../gen/SignupForm.ui.ts"
import { validateSignup } from "../gen/forms.ts"
import Settings from "../gen/Settings.ui.ts"

const note: Note = { id: "n1", title: "Shopping", body: "Milk" }
const edited: Note = { ...note, body: "Oat milk" }
const body = HtmlLocator.role("textbox", { name: "Body" })

describe("NoteEditor", () => {
  it.effect("story: saves the draft and tells its parent", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(NoteEditor, { note })
      s.send(NoteEditorMessage.UpdatedBody({ body: edited.body }))
      assert.strictEqual(s.model.draft, edited.body)
      assert.deepStrictEqual(s.subscriptions, ["autosave:1"])
      s.send(NoteEditorMessage.RequestedSave()).expectExact(SaveNote)
      assert.deepStrictEqual(s.pending[0].command.args, { note: edited })
      s.resolve(SaveNote, NoteEditorMessage.SucceededSaveNote({ note: edited }))
      assert.strictEqual(s.model.saved, edited.body)
      s.emitted(NoteEditorEvents.Saved({ note: edited }))
    })
  )

  it.effect("scene: saves the draft and tells its parent", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(NoteEditor, { note })
      s.type(body, edited.body)
        .expect(body)
        .toHaveValue(edited.body)
        .click(HtmlLocator.role("button", { name: "Save" }))
        .expectExact(SaveNote)
        .expect(HtmlLocator.role("button", { name: "Saving…" }))
        .toBeDisabled(false)
        .resolve(SaveNote, NoteEditorMessage.SucceededSaveNote({ note: edited }))
        .emitted(NoteEditorEvents.Saved({ note: edited }))
        .expect(HtmlLocator.role("button", { name: "Save" }))
        .toBeDisabled()
    })
  )

  it.effect("scene: saves on Ctrl+S instead of opening the browser's save dialog", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(NoteEditor, { note })
      s.type(body, edited.body).keydown(body, "s", { ctrl: true })
      assert.isTrue(s.defaultPrevented)
      s.expectExact(SaveNote)
        .resolve(SaveNote, NoteEditorMessage.SucceededSaveNote({ note: edited }))
        .emitted(NoteEditorEvents.Saved({ note: edited }))
      assert.isFalse(s.defaultPrevented)
    })
  )

  it.effect("scene: discards from the actions menu after asking, and Escape keeps the changes", () =>
    Effect.gen(function* () {
      const discard = HtmlLocator.role("dialog", { name: "Discard your changes?" })
      const actions = HtmlLocator.role("menu", { name: "Note actions" })
      const s = yield* HtmlScene.make(NoteEditor, { note })
      s.type(body, edited.body)
        .click("More actions")
        .expect(actions)
        .toExist()
        .click("Discard changes")
        .expect(actions)
        .toBeAbsent()
        .expect(discard)
        .toExist()
        .fire(discard, "cancel")
        .expect(discard)
        .toBeAbsent()
        .expect(body)
        .toHaveValue(edited.body)
        .click("More actions")
        .click("Discard changes")
        .click(HtmlLocator.role("button", { name: "Discard" }))
        .expect(body)
        .toHaveValue(note.body)
    })
  )

  it.effect("scene: shows why a save failed", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(NoteEditor, { note })
      s.type(body, edited.body)
        .submit(body)
        .resolve(SaveNote, NoteEditorMessage.FailedSaveNote({ reason: "You are offline" }))
        .expect(HtmlLocator.role("alert"))
        .toHaveText("You are offline")
    })
  )
})

describe("NotePage", () => {
  it.effect("shows a notice when the editor saves", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(NotePageNoDeps, { id: note.id })
      s.loaded("note", note)
        .childEmit(NoteEditor, note.id, NoteEditorEvents.Saved({ note }))
        .expect(HtmlLocator.role("status"))
        .toHaveText("Saved")
    })
  )
})

it.layer(SaveNote.layer.pipe(Layer.provideMerge(Notes.layerMemory([note]))), { buildPerTest: true })(
  "SaveNote",
  (it) => {
    it.effect("writes through Notes, and turns a failure into a message", () =>
      Effect.gen(function* () {
        const notes = yield* Notes
        assert.deepStrictEqual(
          yield* SaveNote.make({ note: edited }).effect,
          NoteEditorMessage.SucceededSaveNote({ note: edited })
        )
        assert.deepStrictEqual(yield* notes.get(note.id), edited)
        assert.deepStrictEqual(
          yield* SaveNote.make({ note: { ...note, title: "" } }).effect,
          NoteEditorMessage.FailedSaveNote({ reason: "A note needs a title" })
        )
      })
    )
  }
)

const NoteEditorTest = NoteEditorNoDeps.pipe(Component.provide(SaveNote.layer))

it.layer(Layer.mergeAll(Notes.layerMemory([note]), TestHost.layer()), { buildPerTest: true })(
  "NoteEditor as a Play",
  (it) => {
    it.effect("autosaves an edit", () =>
      Effect.gen(function* () {
        const notes = yield* Notes
        const play = yield* HtmlPlay.make(NoteEditorTest, { note })
        yield* play.type(body, edited.body)
        yield* TestClock.adjust("2 seconds")
        yield* play.expect(body).toHaveValue(edited.body)
        assert.deepStrictEqual(yield* notes.get(note.id), edited)
        assert.deepStrictEqual(play.root.emitted, [NoteEditorEvents.Saved({ note: edited })])
      })
    )
  }
)

describe("Mounts", () => {
  it.effect("edited", () =>
    Effect.gen(function* () {
      const s = yield* Scene.make(Snippet, {})
      s.expectMount(AttachEditor({ text: "" }))
        .mounted(Measure, 320)
        .mounted(AttachEditor, "let x = 1")
        .expectMount(AttachEditor({ text: "let x = 1" }))
    })
  )
})

describe("Document events", () => {
  it.effect("steered", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Snake, {})
      s.click(Locator.text("Start"))
        .fireDocument("keydown", { key: "ArrowUp", editable: true })
        .expectIgnored()
        .fireDocument("keydown", { key: "ArrowUp", repeat: true })
        .expectIgnored()
        .fireDocument("keydown", { key: "ArrowUp" })
        .expectDefaultPrevented()
        .fireDocument("keydown", { key: "ArrowDown" })
        .expectIgnored()
        .fireDocument("keydown", { key: "Escape" })
      s.expect(Locator.text("Start")).toExist()
    })
  )
})

describe("Forms", () => {
  it.effect("checkedUsername", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SignupForm, {})
      const username = () => validateSignup(s.model.form, s.queries.usernameTaken).fields.username
      s.send(SignupFormMessage.UpdatedField({ name: "username", value: "ad" }))
      s.send(SignupFormMessage.UpdatedField({ name: "username", value: "ada" }))
      s.loaded("usernameTaken", true)
      s.send(SignupFormMessage.UpdatedField({ name: "username", value: "ada_l" }))
      s.loaded("usernameTaken", false)
      assert.strictEqual(username()._tag, "Valid")
    })
  )

  it.effect("rejectedEmail", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SignupForm, {})
      const account = { username: "ada_l", email: "ada@example.com", password: Redacted.make("correct horse") }
      s.send(SignupFormMessage.UpdatedField({ name: "username", value: account.username }))
        .loaded("usernameTaken", false)
        .send(SignupFormMessage.UpdatedField({ name: "email", value: account.email }))
        .send(SignupFormMessage.UpdatedSecret({ name: "password", value: account.password }))
        .send(SignupFormMessage.UpdatedSecret({ name: "confirm", value: account.password }))
        .send(SignupFormMessage.SubmittedForm())
        .expectExact(CreateAccount)
        .keepPending(CreateAccount)
        .send(SignupFormMessage.UpdatedField({ name: "email", value: "grace@example.com" }))
        .resolve(
          CreateAccount,
          SignupFormMessage.FailedCreateAccount({ field: "email", message: "That email already has an account" })
        )
      const before = validateSignup(s.model.form, s.queries.usernameTaken).fields.email
      s.send(SignupFormMessage.UpdatedField({ name: "email", value: "ada@example.org" }))
      const after = validateSignup(s.model.form, s.queries.usernameTaken).fields.email
      assert.deepStrictEqual([before._tag, after._tag], ["Invalid", "Valid"])
    })
  )
})

it.layer(TestHost.layer(), { buildPerTest: true })("Keep-alive (added)", (it) => {
  it.effect("keeps what was typed in a hidden tab", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Settings, {})
      yield* play.type(HtmlLocator.label("Display name"), "Ada")
      yield* play.click(HtmlLocator.role("button", { name: "Billing" }))
      yield* play.expect(HtmlLocator.label("Display name")).toBeAbsent()
      yield* play.click(HtmlLocator.role("button", { name: "Profile" }))
      yield* play.expect(HtmlLocator.label("Display name")).toHaveValue("Ada")
    })
  )
})
