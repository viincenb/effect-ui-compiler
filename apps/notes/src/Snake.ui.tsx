// Official example: "Document and window events" (ai-docs 25_document-events.ts).
import { HtmlSubscription } from "@effect/ui/html"
import { Schema } from "effect"
import { component, message, state, subscribe } from "@effect/ui-sfc"

const Direction = Schema.Literals(["up", "down", "left", "right"])
const arrows: ReadonlyArray<readonly [key: string, direction: typeof Direction.Type]> = [
  ["ArrowUp", "up"],
  ["ArrowDown", "down"],
  ["ArrowLeft", "left"],
  ["ArrowRight", "right"]
]
const opposite = { up: "down", down: "up", left: "right", right: "left" } as const

export default component("Snake", () => {
  let running = state(false)
  let heading = state(Direction, "right")

  const ClickedStart = message(() => {
    running = true
  })
  const PressedArrow = message({ direction: Direction }, ({ direction }) => {
    heading = direction
  })
  const PressedEscape = message(() => {
    running = false
  })

  // Keys no element hears: a document-level shortcut table, on only while running.
  subscribe(
    () =>
      running &&
      HtmlSubscription.shortcuts([
        { key: "Escape", message: PressedEscape, whileTyping: true },
        ...arrows.flatMap(([key, direction]) =>
          direction === opposite[heading] ? [] : [{ key, message: PressedArrow({ direction }) }]
        )
      ])
  )

  return running ? <p>{`heading ${heading}`}</p> : <button onClick={ClickedStart}>Start</button>
})
