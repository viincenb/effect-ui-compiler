/**
 * The runtime-JSX probe's deliberate type errors: TypeScript 7 must reject
 * exactly these lines of test/cases, and nothing else in the package.
 * Change EXPECTED only together with a note in .notes/RESEARCH.md.
 */
import { typecheck } from "@effect-ui-sfc/compiler/check"
import path from "node:path"
import { expect, it } from "vite-plus/test"

const pkg = path.resolve(import.meta.dirname, "..")

const EXPECTED = [
  "test/cases/C_requirements.tsx:67", // naive JSX smuggling a child with requirements: rejected
  "test/cases/C_requirements.tsx:79", // missing required prop
  "test/cases/C_requirements.tsx:81", // onEmit returning another component's message
  "test/cases/C_requirements.tsx:90", // a raw component used as a tag
  "test/cases/D_headless.tsx:20", // a button part on a <div>
  "test/cases/D_headless.tsx:85" // KNOWN GAP of runtime JSX: builder rejects a reader outside its Provider, JSX doesn't
]

it("jsx-runtime: type errors exactly at the expected lines", async () => {
  const errors = await typecheck({ tsconfig: path.join(pkg, "tsconfig.json") })
  const found = [...new Set(errors.map((e) => `${path.relative(pkg, e.file)}:${e.line}`))].sort()
  expect(found).toEqual([...EXPECTED].sort())
})
