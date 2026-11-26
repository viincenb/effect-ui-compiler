import { Schema, Stream, Effect } from "effect"
import { Subscription } from "@effect/ui"
import { component, props, state, message, command, run, emit, event, subscribe, isRunning } from "@effect/ui-sfc"

export default component("Counter", () => {
  // Props are Schema fields. Destructured names read like local variables.
  const { label, step } = props({ label: Schema.String, step: Schema.Number })

  // State is a variable. Its Schema is inferred from the literal (or given explicitly).
  let count = state(0)
  let isAutoCounting = state(false)

  // An event this component reports to its parent.
  const Changed = event({ count: Schema.Number })

  // Messages are facts. Their body mutates state like ordinary code;
  // the compiler turns it into a pure update that returns a new Model.
  const ClickedAdd = message({ amount: Schema.Number }, ({ amount }) => {
    count += amount * step
    emit(Changed({ count }))
  })
  const ClickedResetAfterDelay = message(() => {
    run(DelayReset)
  })
  const CompletedDelayReset = message(() => {
    count = 0
  })
  const ClickedToggleAutoCount = message(() => {
    isAutoCounting = !isAutoCounting
  })
  const Ticked = message(() => {
    count++
  })

  // A Command lives next to the message it produces.
  const DelayReset = command(() => Effect.sleep("1 second").pipe(Effect.as(CompletedDelayReset)))

  // Subscriptions read state; the runtime starts and stops them by key.
  subscribe(
    () =>
      isAutoCounting &&
      Subscription.make(
        "tick",
        Stream.tick("1 second").pipe(
          Stream.drop(1),
          Stream.map(() => Ticked)
        )
      )
  )

  // Derived values are plain consts.
  const isNegative = count < 0

  return (
    <div class={["counter", isNegative && "negative"]}>
      <span class="counter-label">{label}</span>
      <button aria-label={`Decrement ${label}`} onClick={ClickedAdd({ amount: -1 })}>
        -
      </button>
      <output>{String(count)}</output>
      <button aria-label={`Increment ${label}`} onClick={ClickedAdd({ amount: 1 })}>
        +
      </button>
      <button disabled={isRunning(DelayReset)} onClick={ClickedResetAfterDelay}>
        {isRunning(DelayReset) ? "Resetting" : "Reset in 1 second"}
      </button>
      <button onClick={ClickedToggleAutoCount}>{isAutoCounting ? "Stop" : "Auto-count"}</button>
    </div>
  )
})
