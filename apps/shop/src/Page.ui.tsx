import { Schema } from "effect"
import { component, state, message } from "@effect/ui-sfc"
import Counter from "./Counter.ui.tsx"

export default component("Page", () => {
  let isCounterShown = state(true)
  let lastSeen = state(0)
  let draft = state("")
  let names = state(Schema.Array(Schema.String), ["Likes", "Stars"])

  const ClickedToggleCounter = message(() => {
    isCounterShown = !isCounterShown
  })
  // A child's event becomes a message of the parent.
  const ChangedCounter = message({ count: Schema.Number }, ({ count }) => {
    lastSeen = count
  })
  // Typed payloads: e is the <input>'s InputPayload.
  const UpdatedDraft = message({ value: Schema.String }, ({ value }) => {
    draft = value
  })
  const SubmittedName = message(() => {
    if (draft === "") return
    names = [...names, draft]
    draft = ""
  })

  return (
    <div class="counter-page">
      <button onClick={ClickedToggleCounter}>{isCounterShown ? "Hide counter" : "Show counter"}</button>
      <p role="status">{`Last change: ${lastSeen}`}</p>
      {isCounterShown &&
        names.map((name) => (
          <Counter key={name} label={name} step={1} onChanged={(e) => ChangedCounter({ count: e.count })} />
        ))}
      <input aria-label="New counter" value={draft} onInput={(e) => UpdatedDraft({ value: e.value })} />
      <button onClick={SubmittedName}>Add counter</button>
    </div>
  )
})
