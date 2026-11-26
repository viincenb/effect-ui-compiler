#!/usr/bin/env node
/**
 * ui-sfc-check <srcDir> <genDir> [include...]
 *   compiles <srcDir> into <genDir>, writes <genDir>/tsconfig.json (extending
 *   the nearest tsconfig.base.json, with `include` type-checked alongside) and
 *   reports compiler errors and type errors at their source lines.
 *
 * ui-sfc-check -p <tsconfig.json>
 *   type-checks a plain project.
 *
 * Both ignore errors inside node_modules: the checker reports variance errors
 * in @effect/ui's own sources, which it ships as .ts.
 */
import { compileAndCheck, format, typecheck } from "../check.ts"

const args = process.argv.slice(2)
if (args[0] === "-p" && args[1]) {
  const types = await typecheck({ tsconfig: args[1] })
  console.log(types.length ? types.map((e) => format(e)).join("\n\n") : "No type errors.")
  process.exitCode = types.length ? 1 : 0
} else {
  const [srcDir, genDir, ...include] = args
  if (!srcDir || !genDir) {
    console.error("usage: ui-sfc-check <srcDir> <genDir> [include...]\n       ui-sfc-check -p <tsconfig.json>")
    process.exit(2)
  }
  const { compile, types } = await compileAndCheck({ srcDir, genDir, include })
  for (const e of compile) console.error(`error: ${format(e)}`)
  console.log(types.length ? types.map((e) => format(e)).join("\n\n") : "No type errors.")
  process.exitCode = compile.length || types.length ? 1 : 0
}
