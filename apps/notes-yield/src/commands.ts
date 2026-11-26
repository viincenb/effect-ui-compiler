// A Command in plain Effect: it returns a domain value and can fail with a typed
// error. The component maps both to its own messages with Command.match.
import { Command } from "@effect/ui"
import { Effect } from "effect"
import { Note, NoteSaveError } from "./fixtures/domain/Note.ts"
import { Notes } from "./fixtures/notes/services/Notes.ts"

export class RenameNote extends Command.Service<RenameNote>()("notes/RenameNote", {
  args: { note: Note },
  success: Note,
  error: NoteSaveError
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const notes = yield* Notes
      return ({ note }) => notes.save(note)
    })
  )
}
