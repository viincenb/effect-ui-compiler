// Official example: "Building a component" (ai-docs/src/10_ui/10_basics.ts,
// fixtures/notes/components/NoteEditor.ts), written as a single-file component.
import { Effect, Layer, Schema, Stream } from "effect"
import { Subscription } from "@effect/ui"
import {
  commandService,
  component,
  emit,
  event,
  isRunning,
  message,
  props,
  provide,
  run,
  state,
  subscribe
} from "@effect/ui-sfc"
import { Note, NotesTag } from "./fixtures/domain/Note.ts"
import { Notes } from "./fixtures/notes/services/Notes.ts"

export default component("NoteEditor", () => {
  const { note } = props({ note: Note })

  let draft = state(Schema.String, note.body)
  let saved = state(Schema.String, note.body)
  let edits = state(0)
  let error = state(Schema.NullOr(Schema.String), null)
  let confirming = state(false)
  let actionsOpen = state(false)

  const Saved = event({ note: Note })

  // A Command.Service declared next to the messages it answers with. Its
  // `success` is this component's messages; the implementation is a Layer.
  const SaveNote = commandService(
    "notes/SaveNote",
    { args: { note: Note }, mode: "queue", invalidates: () => [NotesTag] },
    Effect.gen(function* () {
      const notes = yield* Notes
      return ({ note }) =>
        notes.save(note).pipe(
          Effect.match({
            onSuccess: (note) => SucceededSaveNote({ note }),
            onFailure: (error) => FailedSaveNote({ reason: error.reason })
          })
        )
    })
  )
  provide(SaveNote.layer.pipe(Layer.provide(Notes.layerHttp)))

  // Shared steps, like the guide's update slices.
  function closeActions() {
    actionsOpen = false
  }

  const UpdatedBody = message({ body: Schema.String }, ({ body }) => {
    draft = body
    edits++
  })
  const RequestedSave = message(() => {
    if (draft === saved) return
    closeActions()
    error = null
    run(SaveNote.make({ note: { ...note, body: draft } }))
  })
  const SucceededSaveNote = message({ note: Note }, ({ note }) => {
    saved = note.body
    emit(Saved({ note }))
  })
  const FailedSaveNote = message({ reason: Schema.String }, ({ reason }) => {
    error = reason
  })
  const ClickedDiscard = message(() => {
    closeActions()
    confirming = true
  })
  const ToggledActions = message({ open: Schema.Boolean }, ({ open }) => {
    actionsOpen = open
  })
  const SubmittedDiscardForm = message({ choice: Schema.String }, ({ choice }) => {
    if (choice === "discard") draft = saved
    confirming = false
  })
  const CancelledDiscardDialog = message(() => {
    confirming = false
  })
  const ClosedDiscardDialog = message(() => {
    confirming = false
  })

  // Autosave two seconds after the last edit: the key changes with each edit.
  subscribe(
    () =>
      draft !== saved &&
      Subscription.make("autosave", edits, () => Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), RequestedSave)))
  )

  // A local view function, used as a tag below.
  const DiscardDialog = ({ open }: { readonly open: boolean }) => (
    <dialog
      aria-label="Discard your changes?"
      modal={open}
      onCancel={CancelledDiscardDialog}
      onClose={ClosedDiscardDialog}
    >
      <h2>Discard your changes?</h2>
      <form
        onSubmit={({ entries }) =>
          SubmittedDiscardForm({ choice: entries.find(([name]) => name === "choice")?.[1] ?? "" })
        }
      >
        <button name="choice" value="keep">
          Keep editing
        </button>
        <button name="choice" value="discard">
          Discard
        </button>
      </form>
    </dialog>
  )

  return (
    <div>
      <form aria-label="Edit note" onSubmit={RequestedSave}>
        <h2>{note.title}</h2>
        <textarea
          aria-label="Body"
          value={draft}
          class={["note-body", draft !== saved && "unsaved"]}
          onInput={({ value }) => UpdatedBody({ body: value })}
          onKeydown={[
            ({ ctrl, key, meta }) => ((ctrl || meta) && key === "s" ? RequestedSave : undefined),
            { preventDefault: true }
          ]}
        />
        <button type="submit" disabled={draft === saved}>
          {isRunning(SaveNote) ? "Saving…" : "Save"}
        </button>
        <button type="button" popovertarget={`actions-${note.id}`} style={`anchor-name: --actions-${note.id}`}>
          More actions
        </button>
        <div
          id={`actions-${note.id}`}
          role="menu"
          aria-label="Note actions"
          style={`position-anchor: --actions-${note.id}; position-area: bottom span-left; margin: 0`}
          popover={["auto", actionsOpen]}
          onToggle={({ open }) => ToggledActions({ open })}
        >
          <button type="button" disabled={draft === saved} onClick={ClickedDiscard}>
            Discard changes
          </button>
        </div>
        {error !== null && <p role="alert">{error}</p>}
      </form>
      <DiscardDialog open={confirming} />
    </div>
  )
})
