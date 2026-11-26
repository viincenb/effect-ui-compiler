import { Command } from "@effect/ui"
import { Schema } from "effect"
import { component, message, props, run, state } from "@effect/ui-sfc"
import { GetNote } from "./fixtures/queries/GetNote.ts"
import { SearchNotes } from "./fixtures/queries/SearchNotes.ts"
import SessionProvider from "./SessionProvider.ui.tsx"
import { RenameNote } from "./commands.ts"

export default component("NoteView", function* () {
  const { id } = yield* props({ id: Schema.String })
  let notice = yield* state("")

  const session = yield* SessionProvider // context: the nearest SessionProvider
  const note = yield* GetNote({ id }) // data: suspends until loaded; can fail with NoteNotFound
  const related = yield* SearchNotes({ q: note.title.split(" ")[0] ?? "", page: 1, sort: "asc" }) // waits for note

  const ClickedRename = message(() => {
    run(
      RenameNote.make({ note: { ...note, title: `${note.title}!` } }).pipe(
        Command.match({
          onSuccess: (saved) => SucceededRename({ title: saved.title }),
          onFailure: (error) => FailedRename({ reason: error.reason })
        })
      )
    )
  })
  const SucceededRename = message({ title: Schema.String }, ({ title }) => {
    notice = `Renamed to ${title}`
  })
  const FailedRename = message({ reason: Schema.String }, ({ reason }) => {
    notice = reason
  })

  return (
    <article>
      <h1>{note.title}</h1>
      <p>{`Signed in as ${session.user}`}</p>
      <ul aria-label="Related">
        {related.notes
          .filter((n) => n.id !== note.id)
          .map((n) => (
            <li key={n.id}>{n.title}</li>
          ))}
      </ul>
      <button onClick={ClickedRename}>Rename</button>
      {notice !== "" && <p role="status">{notice}</p>}
    </article>
  )
})
