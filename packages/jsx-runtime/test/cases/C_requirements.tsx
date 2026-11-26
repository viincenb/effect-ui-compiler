import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Context, Effect, Schema } from "effect"
import { render } from "@effect-ui-sfc/jsx-runtime/jsx-runtime"
import type { RequirementsOf } from "@effect-ui-sfc/jsx-runtime/jsx-runtime"

// A service the child's Command needs.
// The app service is declared with Command.Service; its implementation is
// attached with toLayer, and the Command type is what components require.
export class Analytics extends Context.Service<Analytics, {
  readonly track: (name: string) => Effect.Effect<void>
}>()("Analytics") {}

export class Track extends Command.Service<Track>()("likes/Track", {
  args: {},
  success: Schema.suspend(() => LikeMessage)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const analytics = yield* Analytics
    return () => analytics.track("liked").pipe(Effect.as(LikeMessage.CompletedTrack()))
  }))
}

const LikeMessage = UiSchema.TaggedEnum({ ClickedLike: {}, CompletedTrack: {} })

export const LikeButton = Html.component({
  name: "LikeButton",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.Number,
  message: LikeMessage,
  events: UiSchema.TaggedEnum({ Liked: {} })
}).make({
  init: () => 0,
  update: {
    ClickedLike: ($) => $.run(Track.make({})),
    CompletedTrack: ($) => $.model
  },
  view: (h) => h.button.on("click", LikeMessage.ClickedLike()).children(h.props.label)
})



const PageMessage = UiSchema.TaggedEnum({ LikedPost: {} })
const Unrelated = UiSchema.TaggedEnum({ SomethingElse: {} })
const def = {
  name: "Page",
  model: Schema.Null,
  message: PageMessage
} as const

// 1) Builder API: the requirement flows up.
export const PageBuilder = Html.component(def).make({
  init: () => null,
  update: { LikedPost: ($) => $.model },
  view: (h) => h.main(LikeButton(h, { props: { label: "Like" }, onEmit: { Liked: () => PageMessage.LikedPost() } }))
})
export const r1: RequirementsOf<typeof PageBuilder> = null as unknown as Track

// 2) Naive JSX: call the child through JSX with the builder inside {}.
// EXPECTED ERROR on the view line. History: with JSX.Element = Content<any, any>
// this compiled and the page's requirements became `any`, silently disabling
// the missing-service check. With JSX content typed requirement-free
// (Content<never, never>), a child that needs services is rejected here instead.
export const PageNaive = Html.component(def).make({
  init: () => null,
  update: { LikedPost: ($) => $.model },
  view: (h) => <main>{LikeButton(h, { props: { label: "Like" } })}</main>
})

// 3) Jsx.render with a uses list: requirement restored, onEmit checked.
export const PageJsx = Html.component(def).make({
  init: () => null,
  update: { LikedPost: ($) => $.model },
  view: (h) =>
    render(h, { LikeButton }, ({ LikeButton }) => (
      <main>
        <LikeButton key="a" label="Like" onEmit={{ Liked: () => PageMessage.LikedPost() }} />
        {/* EXPECT ERROR: missing required prop */}
        <LikeButton key="b" />
        {/* EXPECT ERROR: onEmit returns another component's message */}
        <LikeButton key="c" label="x" onEmit={{ Liked: () => Unrelated.SomethingElse() }} />
      </main>
    ))
})
export const r3: RequirementsOf<typeof PageJsx> = null as unknown as Track
type R3 = RequirementsOf<typeof PageJsx>
export const r3Kept: [R3] extends [never] ? "requirement LOST" : "kept" = "kept"

// 4) A raw component used as a tag is rejected, so nothing bypasses the list.
export const bypass = () => <LikeButton label="x" />
