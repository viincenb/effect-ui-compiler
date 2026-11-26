// From the official ai-docs 24_mounts.ts, unchanged: mounts are defined once at module level.
import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"

interface Editor {
  readonly text: () => string
  readonly setText: (text: string) => void
  readonly onChange: (f: (text: string) => void) => void
  readonly destroy: () => void
}
declare const createEditor: (node: HTMLElement) => Editor

export const Measure = Mount.make("Measure", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => node.getBoundingClientRect().width)
)

export const AttachEditor = Mount.makeStream(
  "AttachEditor",
  { args: { text: Schema.String } },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<string>(
      Effect.fnUntraced(function* (queue) {
        const editor = yield* Effect.acquireRelease(
          Effect.sync(() => createEditor(node)),
          (editor) => Effect.sync(() => editor.destroy())
        )
        editor.onChange((text) => Queue.offerUnsafe(queue, text))
        yield* Stream.runForEach(changes, ({ text }) =>
          Effect.sync(() => {
            if (editor.text() !== text) editor.setText(text)
          })
        ).pipe(Effect.forkScoped)
      })
    )
)
