import { Subscription } from "@effect/ui"
import { Effect, Stream } from "effect"
import { composable, subscribe } from "@effect/ui-sfc"

// An effect hook: sends the host's message `delay` after the last change of `key`.
// The arguments are the host's own state and message, checked in the host.
export const useAutosave = composable((name: string, isDirty: boolean, key: unknown, save: unknown) => {
  subscribe(
    () => isDirty && Subscription.make(name, key, () => Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), save)))
  )
  return {}
})
