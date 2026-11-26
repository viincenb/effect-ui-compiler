import { Effect, Schema } from "effect"
import { component, props } from "@effect/ui-sfc"
import { GetProfile } from "./fixtures/queries/GetProfile.ts"

export default component("PartialCatch", function*() {
  const { id } = yield* props({ id: Schema.String })
  const profile = yield* GetProfile({ id }).pipe(
    Effect.catchTag("ProfileNotFound", () => Effect.succeed({ name: "Nobody" }))
  )
  return <p>{profile.name}</p>
})
