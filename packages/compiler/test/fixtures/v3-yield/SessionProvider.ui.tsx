import { component, message, share, state } from "@effect/ui-sfc"

// Context: a Provider shares part of its state with everything inside it.
export default component("SessionProvider", () => {
  let user = state("Ada")
  const SignedOut = message(() => {
    user = "guest"
  })
  share(() => ({ user }), { receives: [SignedOut] })
})
