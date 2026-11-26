import { component, state, message, provide } from "@effect/ui-sfc"
import LikeButton from "./LikeButton.ui.tsx"
import { Track } from "./services.ts"

export default component("Feed", () => {
  let totalLikes = state(0)
  const LikedPost = message(() => {
    totalLikes++
  })
  // Services for this component and everything below it.
  provide(Track.layer)
  return (
    <section>
      <p role="status">{`${totalLikes} likes`}</p>
      <LikeButton key="a" postId="a" onLiked={LikedPost} />
      <LikeButton key="b" postId="b" onLiked={LikedPost} />
    </section>
  )
})
