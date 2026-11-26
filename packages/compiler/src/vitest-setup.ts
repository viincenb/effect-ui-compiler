/**
 * Vitest globalSetup for an app: compiles its `src` into `gen` before its tests
 * run, so tests import the same generated code `ui-sfc-check` type-checks.
 *
 *   test: { globalSetup: ["@effect-ui-sfc/compiler/vitest-setup"] }
 */
import fs from "node:fs"
import path from "node:path"
import { compileDir } from "./compile.ts"

export default function setup(project: { readonly config: { readonly root: string } }): void {
  const root = project.config.root
  const gen = path.join(root, "gen")
  fs.rmSync(gen, { recursive: true, force: true })
  const errors = compileDir(path.join(root, "src"), gen)
  if (errors.length)
    throw new Error(`ui-sfc: ${errors.map((e) => `${e.file}:${e.line ?? "?"}: ${e.message}`).join("\n")}`)
}
