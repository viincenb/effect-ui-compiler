import { Effect, Schema } from "effect"
import { component, props } from "@effect/ui-sfc"
import { GetNote } from "./fixtures/queries/GetNote.ts"

// Handles its error locally, the Effect way: it can't fail, so its parent needs no onFailed.
export default component("NoteTitle", function* () {
  const { id } = yield* props({ id: Schema.String })
  const note = yield* GetNote({ id }).pipe(
    Effect.catchTag("NoteNotFound", (e) => Effect.succeed({ id: e.id, title: "Missing note", body: "" }))
  )
  return <h2>{note.title}</h2>
})
