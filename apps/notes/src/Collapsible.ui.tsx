// Official fixture: kit/Collapsible.ts, a component with named slots.
import { component, message, slots, state } from "@effect/ui-sfc"

export default component("Collapsible", () => {
  // The parent fills these; this component decides where and whether they show.
  const { summary, body } = slots()
  let open = state(true)
  const ClickedToggle = message(() => {
    open = !open
  })
  return (
    <section>
      <header>
        {summary}
        <button type="button" aria-expanded={open ? "true" : "false"} onClick={ClickedToggle}>
          {open ? "Hide" : "Show"}
        </button>
      </header>
      {open && body}
    </section>
  )
})
