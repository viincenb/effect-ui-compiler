import { Command, Component } from "@effect/ui"
import { Context, Effect, Layer, Schema } from "effect"

export class Analytics extends Context.Service<
  Analytics,
  {
    readonly track: (name: string) => Effect.Effect<void>
  }
>()("Analytics") {
  static readonly layerConsole = Layer.succeed(Analytics, {
    track: (name) => Effect.log(`track ${name}`)
  })
}

// An app service Command: declared once, implemented with toLayer.
export class Track extends Command.Service<Track>()("likes/Track", {
  args: { name: Schema.String },
  success: Component.Noop
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const analytics = yield* Analytics
      return ({ name }) => analytics.track(name).pipe(Effect.as(Component.noop))
    })
  )
}
