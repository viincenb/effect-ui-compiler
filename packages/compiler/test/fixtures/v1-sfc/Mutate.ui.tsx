import { Schema } from "effect"
import { component, state, message } from "@effect/ui-sfc"

export default component("Mutate", () => {
  let todo = state(Schema.Struct({ title: Schema.String }), { title: "" })
  const Renamed = message(() => {
    todo.title = "x"
  })
  return <p>{todo.title}</p>
})
