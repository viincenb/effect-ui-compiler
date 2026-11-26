import { component } from "@effect/ui-sfc"
// Interop: a hand-written builder component, used as a tag.
import { Disclosure } from "./kit/Disclosure.ts"

export default component("Details", () => (
  <Disclosure>
    {(disclosure) => (
      <section class="details">
        <button use={disclosure.trigger}>Shipping</button>
        {disclosure.isOpen && <div use={disclosure.panel}>Arrives in 3 days.</div>}
      </section>
    )}
  </Disclosure>
))
