import { Schema } from "effect"
import { component, message, state } from "@effect/ui-sfc"
import { useAutosave } from "./useAutosave.use.tsx"

export default component("Editor", () => {
  let draft = state("")
  let saved = state("")
  let edits = state(0)
  const UpdatedDraft = message({ value: Schema.String }, ({ value }) => {
    draft = value
    edits++
  })
  const RequestedSave = message(() => {
    saved = draft
  })

  const autosave = useAutosave("autosave", draft !== saved, edits, RequestedSave)

  return (
    <div>
      <textarea aria-label="Draft" value={draft} onInput={({ value }) => UpdatedDraft({ value })} />
      <p role="status">{draft === saved ? "All changes saved" : "Unsaved changes"}</p>
    </div>
  )
})
