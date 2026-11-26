// Official example: "Composing components, data and Layers"
// (ai-docs/src/10_ui/20_composition.ts, fixtures/pages/notes/NotePage.ts).
import { Head } from "@effect/ui"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { component, head, message, props, provide, query, state } from "@effect/ui-sfc"
import { GetNote } from "./fixtures/queries/GetNote.ts"
import { NoteActivity } from "./fixtures/notes/components/NoteActivity.ts"
import { ActivityLog } from "./fixtures/notes/components/ActivityLog.ts"
import { Notes } from "./fixtures/notes/services/Notes.ts"
import Collapsible from "./Collapsible.ui.tsx"
import NoteEditor from "./NoteEditor.ui.tsx"

export default component("NotePage", () => {
  const { id } = props({ id: Schema.String })
  let notice = state("")

  // The runtime fetches, caches and refetches; `note` is an AsyncResult.
  const note = query(GetNote, () => ({ id }))

  const SavedNote = message(() => {
    notice = "Saved"
  })
  const FailedEditor = message(() => {
    notice = "The editor crashed"
  })

  head(() => [Head.title(AsyncResult.isSuccess(note) ? note.value.title : `Note ${id}`)])

  // Domain Layers live with the component that needs them; a feature service
  // gets its implementation here too.
  provide(GetNote.layer.pipe(Layer.provide(Notes.layerHttp)), NoteActivity.toLayer(ActivityLog))

  return AsyncResult.match(note, {
    onInitial: () => <p>Loading note…</p>,
    onFailure: () => <p>This note doesn't exist.</p>,
    onSuccess: ({ value: note }) => (
      <article>
        <Collapsible
          key="note"
          slot:summary={<h2>{note.title}</h2>}
          slot:body={[
            <NoteEditor
              key={note.id}
              note={note}
              onSaved={SavedNote}
              onFailure={FailedEditor}
              fallback={() => <p>The editor is unavailable.</p>}
            />,
            <NoteActivity.render
              key="activity"
              noteId={note.id}
              fallback={(result) => <p>{AsyncResult.isInitial(result) ? "Loading activity…" : "No activity."}</p>}
            />
          ]}
        />
        {notice !== "" && <p role="status">{notice}</p>}
      </article>
    )
  })
})
