// Official example: "Headless components" (ai-docs 22_headless-components.ts,
// fixtures/notes/components/NoteLinkPicker.ts): consuming Listbox's parts.
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { component, emit, event, message, props, provide, query, state } from "@effect/ui-sfc"
import { ListNotes } from "./fixtures/queries/ListNotes.ts"
import { Notes } from "./fixtures/notes/services/Notes.ts"
import Listbox from "./Listbox.ui.tsx"

const excerpt = (body: string) => (body.length > 60 ? body.slice(0, 60) + "…" : body)

export default component("NoteLinkPicker", () => {
  const { noteId } = props({ noteId: Schema.String })
  let linked = state(Schema.NullOr(Schema.String), null)
  const Linked = event({ id: Schema.String })
  const notes = query(ListNotes, () => ({}))

  const PickedLink = message({ id: Schema.String }, ({ id }) => {
    linked = id
    emit(Linked({ id }))
  })

  provide(ListNotes.layer.pipe(Layer.provide(Notes.layerHttp)))

  return AsyncResult.match(notes, {
    onInitial: () => <p>Loading notes…</p>,
    onFailure: () => <p>The notes couldn't be loaded.</p>,
    onSuccess: ({ value }) => {
      const byId = new Map(value.filter((note) => note.id !== noteId).map((note) => [note.id, note]))
      return (
        <Listbox
          options={Array.from(byId.values(), (note) => ({ id: note.id, label: note.title }))}
          selected={linked}
          onPicked={({ id }) => PickedLink({ id })}
        >
          {(listbox) => (
            <div class="link-picker">
              <button use={listbox.trigger}>
                {linked === null ? "Link to a note…" : `Linked: ${byId.get(linked)?.title ?? "a removed note"}`}
              </button>
              <div use={listbox.popup} aria-label="Link to a note">
                <input use={listbox.input} aria-label="Filter notes" placeholder="Filter notes" />
                <ul use={listbox.list} aria-label="Notes">
                  {listbox.shown.map((option) => (
                    <li use={[listbox.option, option]} key={option.id} class={listbox.active === option.id && "active"}>
                      <strong>{option.label}</strong>
                      <span>{excerpt(byId.get(option.id)?.body ?? "")}</span>
                    </li>
                  ))}
                </ul>
                {listbox.shown.length === 0 && <p>No notes match.</p>}
              </div>
            </div>
          )}
        </Listbox>
      )
    }
  })
})
