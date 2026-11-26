import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"

export class ProfileNotFound extends Schema.TaggedError<ProfileNotFound>()("ProfileNotFound", { id: Schema.String }) {}
export class ProfileHidden extends Schema.TaggedError<ProfileHidden>()("ProfileHidden", { id: Schema.String }) {}

// A query that can fail two ways.
export class GetProfile extends Query.Service<GetProfile>()("people/GetProfile", {
  args: { id: Schema.String },
  success: Schema.Struct({ name: Schema.String }),
  error: Schema.Union([ProfileNotFound, ProfileHidden]),
  staleTime: "1 minute"
}) {
  static readonly layer = this.toLayer(({ id }) => Effect.fail(new ProfileNotFound({ id })))
}
