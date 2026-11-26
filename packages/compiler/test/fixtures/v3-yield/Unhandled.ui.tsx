import { component } from "@effect/ui-sfc"
import NoteView from "./NoteView.ui.tsx"
import NoteTitle from "./NoteTitle.ui.tsx"

export default component("Unhandled", () => (
  <main>
    <NoteTitle id="a" />
    <NoteView id="a" pending={<p>Loading…</p>} />
  </main>
))
