import { Schema } from "effect"
import { component, message, props, provide, state } from "@effect/ui-sfc"
import { GetNote } from "./fixtures/queries/GetNote.ts"
import { ListNotes } from "./fixtures/queries/ListNotes.ts"
import { SearchNotes } from "./fixtures/queries/SearchNotes.ts"
import { RenameNote } from "./commands.ts"
import SessionProvider from "./SessionProvider.ui.tsx"
import NoteView from "./NoteView.ui.tsx"
import NoteTitle from "./NoteTitle.ui.tsx"
import Dashboard from "./Dashboard.ui.tsx"

export default component("Page", () => {
  const { id } = props({ id: Schema.String })
  let problem = state("")
  const FailedNote = message({ reason: Schema.String }, ({ reason }) => {
    problem = reason
  })

  // The queries' and the Command's Layers; Notes is left to the app (or the test).
  provide(GetNote.layer, SearchNotes.layer, ListNotes.layer, RenameNote.layer)

  return (
    <SessionProvider>
      <main>
        <NoteTitle key={`title-${id}`} id={id} />
        {problem !== "" ? (
          <p role="alert">{problem}</p>
        ) : (
          <NoteView
            key={id}
            id={id}
            pending={<p>Loading note…</p>}
            onFailed={(e) => FailedNote({ reason: `${e.error._tag}: ${e.error.id}` })}
          />
        )}
        <Dashboard
          key="dashboard"
          id={id}
          pending={<p>Loading dashboard…</p>}
          onFailed={(e) => FailedNote({ reason: e.error._tag })}
        />
      </main>
    </SessionProvider>
  )
})
