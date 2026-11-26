import { Schema } from "effect"
import { component, state, message } from "@effect/ui-sfc"
import Counter from "./Counter.ui.tsx"
import { messages as cart } from "./CartProvider.ui.tsx"

export default component("Broken", () => {
  let count = state(0)
  let draft = state("")
  const UpdatedDraft = message({ value: Schema.String }, ({ value }) => {
    draft = value
  })
  const ClickedReset = message(() => {
    count = "zero"
  })
  return (
    <div>
      <button onClick={cart.RequestedAddItem()}>another component's message</button>
      <input onInput={(e) => UpdatedDraft({ value: e.checked })} />
      <div onSubmit={ClickedReset}>no submit on a div</div>
      <Counter key="a" label="Likes" />
      <Counter key="b" label="Stars" step={1} onChangd={ClickedReset} />
    </div>
  )
})
