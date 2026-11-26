// Official pattern: "Keep-alive children" (LLMS.md). A tab's form keeps what
// the user typed while the other tab shows.
import { Schema } from "effect"
import { component, message, state } from "@effect/ui-sfc"
import Draft from "./Draft.ui.tsx"

export default component("Settings", () => {
  let tab = state(Schema.Literals(["profile", "billing"]), "profile")
  const ClickedTab = message({ tab: Schema.Literals(["profile", "billing"]) }, ({ tab: next }) => {
    tab = next
  })
  return (
    <section>
      <button onClick={ClickedTab({ tab: "profile" })}>Profile</button>
      <button onClick={ClickedTab({ tab: "billing" })}>Billing</button>
      {tab === "profile" ? (
        <KeepAlive>
          <Draft key="profile" label="Display name" />
        </KeepAlive>
      ) : (
        <KeepAlive>
          <Draft key="billing" label="Billing email" />
        </KeepAlive>
      )}
    </section>
  )
})
