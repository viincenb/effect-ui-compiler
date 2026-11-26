// Official example: "Mounts" (ai-docs 24_mounts.ts).
import { Mount } from "@effect/ui"
import { Schema } from "effect"
import { component, message, state } from "@effect/ui-sfc"
import { AttachEditor, Measure } from "./mounts.ts"

export default component("Snippet", () => {
  let text = state("")
  let width = state(0)
  const CompletedMeasure = message({ width: Schema.Number }, ({ width: measured }) => {
    width = measured
  })
  const UpdatedCode = message({ text: Schema.String }, ({ text: typed }) => {
    text = typed
  })
  return (
    <section onMount={Measure().pipe(Mount.map((width) => CompletedMeasure({ width })))}>
      <div onMount={AttachEditor({ text }).pipe(Mount.map((text) => UpdatedCode({ text })))} />
      <p>{`${text.length} characters in ${width}px`}</p>
    </section>
  )
})
