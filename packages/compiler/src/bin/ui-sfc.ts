#!/usr/bin/env node
/**
 * ui-sfc <srcDir> <outDir>: compiles every .ui.tsx file of a folder (with a
 * source map each) and copies the other TypeScript files.
 */
import { compileDir } from "../compile.ts"

const [srcDir, outDir] = process.argv.slice(2)
if (!srcDir || !outDir) {
  console.error("usage: ui-sfc <srcDir> <outDir>")
  process.exit(2)
}
const errors = compileDir(srcDir, outDir)
for (const e of errors) console.error(`error: ${e.file}:${e.line ?? "?"}: ${e.message}`)
process.exitCode = errors.length ? 1 : 0
