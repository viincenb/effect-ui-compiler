import { component } from "@effect/ui-sfc"
import { Notes } from "./fixtures/notes/services/Notes.ts"

export default component("YieldService", function*() {
  const notes = yield* Notes
  return <p>{String(notes)}</p>
})
