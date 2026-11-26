import { Schema } from "effect"
import { component, message, state } from "@effect/ui-sfc"
import { usePagination } from "./usePagination.use.tsx"
import { useDisclosure } from "./useDisclosure.use.tsx"

const all = Array.from({ length: 8 }, (_, i) => `Note ${i + 1}`)

export default component("NotesList", () => {
  let search = state("")
  const shown = all.filter((n) => n.toLowerCase().includes(search.toLowerCase()))

  // Two instances of one composable: their state and messages never collide.
  const notes = usePagination(3, shown.length)
  const archive = usePagination(2, all.length)
  const filters = useDisclosure(false)

  const UpdatedSearch = message({ value: Schema.String }, ({ value }) => {
    search = value
    notes.reset() // a composable's action, called from the host's message
  })
  const ClickedClear = message(() => {
    search = ""
    notes.reset()
    filters.close()
  })

  return (
    <div>
      <button aria-expanded={String(filters.open)} onClick={filters.Toggled}>
        Filters
      </button>
      {filters.open && (
        <div role="search">
          <input aria-label="Search" value={search} onInput={({ value }) => UpdatedSearch({ value })} />
          <button onClick={ClickedClear}>Clear</button>
        </div>
      )}
      <section aria-label="Notes">
        <ul>
          {shown.slice(notes.start, notes.end).map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        <button onClick={notes.ClickedPrevious}>Previous notes</button>
        <span>{`Page ${notes.page} of ${notes.pageCount}`}</span>
        <button onClick={notes.ClickedNext}>Next notes</button>
      </section>
      <section aria-label="Archive">
        <span>{`Archive page ${archive.page} of ${archive.pageCount}`}</span>
        <button onClick={archive.ClickedNext}>Next archive page</button>
      </section>
    </div>
  )
})
