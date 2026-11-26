import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

const CounterMessage = UiSchema.TaggedEnum({ ClickedDecrement: {}, ClickedIncrement: {}, UpdatedLabel: { value: Schema.String } })
const Unrelated = UiSchema.TaggedEnum({ SomethingElse: {} })

// E1: what type does a JSX expression get on TypeScript 7?
const probe = <div class="x" />
type Probe = typeof probe
export const probeIsErased: Probe extends Html.Element<any, any, any, any, any> ? "builder type kept" : "erased to JSX.Element" = "erased to JSX.Element"

export const Counter = Html.component({
  name: "Counter",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.Struct({ count: Schema.Number }),
  message: CounterMessage
}).make({
  init: () => ({ count: 0 }),
  update: {
    ClickedDecrement: ($) => ({ count: $.model.count - 1 }),
    ClickedIncrement: ($) => ({ count: $.model.count + 1 }),
    UpdatedLabel: ($) => $.model
  },
  view: (h, model) => (
    <div class="counter">
      <span class="counter-label">{h.props.label}</span>
      <button aria-label="Decrement" onClick={CounterMessage.ClickedDecrement()}>-</button>
      <output class={["counter-value", model.count < 0 && "negative"]}>{String(model.count)}</output>
      <button aria-label="Increment" onClick={CounterMessage.ClickedIncrement()}>+</button>
      {/* payloads are typed per tag: e is InputPayload */}
      <input onInput={(e) => CounterMessage.UpdatedLabel({ value: e.value })} />
      {/* HOLE: a message from another component compiles */}
      <button onClick={Unrelated.SomethingElse()}>oops</button>
    </div>
  )
})
