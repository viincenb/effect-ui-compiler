import { Effect, Schema } from "effect"
import { component, props } from "@effect/ui-sfc"
import { GetNote } from "./fixtures/queries/GetNote.ts"
import { ListNotes } from "./fixtures/queries/ListNotes.ts"

export default component("Dashboard", function* () {
  const { id } = yield* props({ id: Schema.String })
  // In parallel, like Effect.all anywhere else.
  const [pinned, all] = yield* Effect.all([GetNote({ id }), ListNotes({})])
  // Not suspending: the AsyncResult itself, to show a refetch next to stale data.
  const latest = yield* ListNotes.result({})
  return (
    <section aria-label="Dashboard">
      <p>{`Pinned: ${pinned.title}`}</p>
      <p>{`${all.length} notes`}</p>
      {latest.waiting && <p>Refreshing…</p>}
    </section>
  )
})
