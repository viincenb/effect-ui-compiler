import { Schema } from "effect"
import { component, message, props, state } from "@effect/ui-sfc"

export default component("Draft", () => {
  const { label } = props({ label: Schema.String })
  let text = state("")
  const UpdatedText = message({ value: Schema.String }, ({ value }) => {
    text = value
  })
  return (
    <label>
      {label}
      <input value={text} onInput={({ value }) => UpdatedText({ value })} />
    </label>
  )
})
