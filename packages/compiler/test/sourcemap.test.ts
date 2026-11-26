/** The compiler's source maps: generated code maps back to the .ui.tsx line it came from. */
import { compileFile } from "@effect-ui-sfc/compiler"
import { sourceLine } from "@effect-ui-sfc/compiler/check"
import { TraceMap } from "@jridgewell/trace-mapping"
import fs from "node:fs"
import path from "node:path"
import { expect, it } from "vite-plus/test"

const file = path.resolve(import.meta.dirname, "../../../apps/shop/src/Counter.ui.tsx")
const source = fs.readFileSync(file, "utf8").split("\n")
const { code, map } = compileFile(file, source.join("\n"))
const trace = new TraceMap(map as never)
const lineOf = (needle: string) => source.findIndex((l) => l.includes(needle)) + 1

/** The source line of the first generated occurrence of `needle`, `skip` characters in. */
const mapped = (needle: string, skip = 0) => {
  const at = code.indexOf(needle) + skip
  expect(at, needle).toBeGreaterThanOrEqual(skip)
  const before = code.slice(0, at).split("\n")
  return sourceLine(trace, before.length, before.at(-1)!.length + 1)
}

it("maps the view's elements and messages to their source lines", () => {
  expect(mapped("h.span")).toBe(lineOf(`<span class="counter-label">`))
  expect(mapped(`__Msg.ClickedAdd({ amount: -1 })`)).toBe(lineOf(`ClickedAdd({ amount: -1 })`))
  expect(mapped("h.output")).toBe(lineOf("<output>"))
})

it("maps state, messages and their steps", () => {
  expect(mapped("count: 0")).toBe(lineOf("let count = state(0)"))
  // the handler, from the arrow on
  expect(mapped("ClickedAdd: ($", "ClickedAdd: ".length)).toBe(lineOf("const ClickedAdd = message("))
})

it("names the source and embeds it", () => {
  expect(map.sources).toEqual([file])
  expect(map.sourcesContent?.[0]).toContain(`component("Counter"`)
  expect(code).not.toMatch(/[]/)
})
