import { Schema } from "effect"
import { component, props, state, message, run, event, emit } from "@effect/ui-sfc"
import { Track } from "./services.ts"

export default component("LikeButton", () => {
  const { postId } = props({ postId: Schema.String })
  let likes = state(0)
  const Liked = event({})
  const ClickedLike = message(() => {
    likes++
    // Track needs an app service: that requirement flows up to whoever renders this.
    run(Track.make({ name: `liked ${postId}` }))
    emit(Liked())
  })
  return <button aria-label={`Like post ${postId}`} onClick={ClickedLike}>{`Like (${likes})`}</button>
})
