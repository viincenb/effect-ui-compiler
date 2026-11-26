/**
 * The claims the research makes about the compiler:
 *  - every app's sources compile and their generated code type-checks with
 *    zero errors,
 *  - every error set fails exactly where expected, no more and no fewer.
 * Compile errors come from the SFC compiler, type errors from TypeScript 7 on
 * the generated code, mapped back to source lines.
 *
 * A claim that changes is a finding: change EXPECTED only together with a note
 * in .notes/RESEARCH.md saying what changed and why.
 */
import { compileAndCheck } from "@effect-ui-sfc/compiler/check"
import path from "node:path"
import { describe, expect, it } from "vite-plus/test"

const root = path.resolve(import.meta.dirname, "../../..")
const fixtures = "packages/compiler/test/fixtures"
const at = (file: string, lines: Array<number>) => lines.map((l) => `${file}:${l}`)

// Where each set must fail; a set that isn't listed must have no errors.
const EXPECTED: Record<string, { compile?: Array<string>; types?: Array<string> }> = {
  "v1-sfc errors": {
    compile: at(`${fixtures}/v1-sfc/Mutate.ui.tsx`, [7]),
    types: [
      ...at(`${fixtures}/v1-sfc/Broken.ui.tsx`, [13, 17, 18, 19, 20, 21]),
      ...at(`${fixtures}/v1-sfc/main.ts`, [14, 17])
    ]
  },
  "v2-composables errors": {
    compile: at(`${fixtures}/v2-composables/Peek.ui.tsx`, [7]),
    types: at(`${fixtures}/v2-composables/main.ts`, [6])
  },
  "v3-yield errors": {
    compile: at(`${fixtures}/v3-yield/YieldService.ui.tsx`, [5]),
    types: [
      ...at(`${fixtures}/v3-yield/PartialCatch.ui.tsx`, [7]),
      ...at(`${fixtures}/v3-yield/Unhandled.ui.tsx`, [8]),
      ...at(`${fixtures}/v3-yield/main.ts`, [10])
    ]
  }
}

const SETS = [
  { name: "shop", src: "apps/shop/src" },
  { name: "notes", src: "apps/notes/src" },
  { name: "composables", src: "apps/composables/src" },
  { name: "notes-yield", src: "apps/notes-yield/src" },
  { name: "v1-sfc errors", src: `${fixtures}/v1-sfc` },
  { name: "v2-composables errors", src: `${fixtures}/v2-composables` },
  { name: "v3-yield errors", src: `${fixtures}/v3-yield` }
]

const rel = (e: { file: string; line?: number | undefined }) => `${path.relative(root, e.file)}:${e.line ?? "?"}`
const sorted = (xs: Array<string>) => [...new Set(xs)].sort()

describe.concurrent("compiler claims", () => {
  for (const set of SETS) {
    it(set.name, async () => {
      const expected = EXPECTED[set.name] ?? {}
      const genDir = path.join(root, "packages/compiler/.gen", set.name.replace(/\W+/g, "-"))
      const { compile, types } = await compileAndCheck({ srcDir: path.join(root, set.src), genDir })
      expect(sorted(compile.map(rel)), "compiler errors").toEqual(sorted(expected.compile ?? []))
      expect(sorted(types.map(rel)), "type errors").toEqual(sorted(expected.types ?? []))
    })
  }
})
