#!/usr/bin/env node
/**
 * Type-checks the generated code with tsrs (TypeScript 7 ported to Rust) and
 * reports each diagnostic at its .ui.tsx source line, using the /*@L<n>*\/
 * markers the compiler leaves before every generated expression. (A real tool
 * would use source maps through a Volar or TypeScript-Go plugin, so errors show
 * in the editor.)
 *
 *   ui-sfc-check <srcDir> <genDir> [extra dirs to type-check with it, e.g. test]
 *
 * compiles <srcDir> into <genDir>, writes <genDir>/tsconfig.json (extending the
 * nearest tsconfig.base.json) and reports compiler and type errors.
 *
 *   ui-sfc-check -p <tsconfig.json>
 *
 * type-checks a plain project. Both ignore errors inside node_modules: the checker
 * reports variance errors in @effect/ui's own sources, which it ships as .ts.
 */
import { execFile } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { compileDir } from "./compile.mjs"

const require = createRequire(import.meta.url)
// tsrs, the Rust port of TypeScript 7: it reports the same errors at the same
// lines as tsc 7.0.2 on every set here (see .notes/RESEARCH.md).
const tsrs = path.join(path.dirname(require.resolve("tsrs/package.json")), "bin", "tsrs")

/**
 * Runs the type checker on `tsconfig` and returns its errors outside node_modules, each as
 * `{ file, line, code, message, detail, source }` with absolute paths. Errors
 * in generated files under `genDir` are mapped back to the file of `srcDirs`
 * they came from: a .ui.ts at the line of its nearest marker, any other copied
 * file at its own line.
 */
export async function typecheck({ tsconfig, genDir, srcDirs = [] }) {
  const cwd = path.dirname(path.resolve(tsconfig))
  let output = ""
  try {
    output = (
      await promisify(execFile)(tsrs, ["-p", path.resolve(tsconfig), "--noEmit", "--pretty", "false"], {
        cwd,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024
      })
    ).stdout
  } catch (e) {
    output = e.stdout ?? ""
    if (!output) throw e
  }
  const gen = genDir && path.resolve(genDir)
  const lines = output.split("\n")
  const reported = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(lines[i])
    if (!m) continue
    const [, rel, line, col, code, message] = m
    const detail = []
    while (lines[i + 1]?.startsWith(" ")) detail.push(lines[++i].trim())
    const file = path.resolve(cwd, rel)
    if (file.split(path.sep).includes("node_modules")) continue // the library's own sources
    let srcFile = file
    let src = Number(line)
    if (gen && file.startsWith(gen + path.sep)) {
      const inGen = path.relative(gen, file)
      const isUi = file.endsWith(".ui.ts")
      srcFile =
        srcDirs.map((d) => path.resolve(d, inGen.replace(/\.ui\.ts$/, ".ui.tsx"))).find((p) => fs.existsSync(p)) ?? file
      if (isUi) {
        // the nearest marker at or before the error position
        const text = fs.readFileSync(file, "utf8").split("\n")
        const head = text.slice(0, src - 1).join("\n") + "\n" + text[src - 1].slice(0, Number(col) - 1)
        const markers = [...head.matchAll(/\/\*@L(\d+)\*\//g)]
        src = markers.length ? Number(markers[markers.length - 1][1]) : undefined
      }
    }
    const source =
      src && fs.existsSync(srcFile) ? fs.readFileSync(srcFile, "utf8").split("\n")[src - 1]?.trim() : undefined
    reported.push({ file: srcFile, line: src, code, message, detail: detail.at(-1), source })
  }
  return reported
}

/** The nearest tsconfig.base.json at or above `dir`. */
export function findBaseConfig(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const p = path.join(d, "tsconfig.base.json")
    if (fs.existsSync(p)) return p
    if (path.dirname(d) === d) throw new Error(`no tsconfig.base.json above ${dir}`)
  }
}

/**
 * Compiles `srcDir` into `genDir` (emptied first), writes `genDir/tsconfig.json`
 * including the generated code and `include` (dirs or files, relative to the
 * current directory), and type-checks it. Resolves to `{ compile, types }` errors.
 */
export async function compileAndCheck({ srcDir, genDir, include = [], tsconfig = {} }) {
  fs.rmSync(genDir, { recursive: true, force: true })
  const compile = compileDir(srcDir, genDir)
  const config = path.join(genDir, "tsconfig.json")
  const rel = (p) => path.relative(genDir, path.resolve(p)) || "."
  fs.writeFileSync(
    config,
    JSON.stringify({ extends: rel(findBaseConfig(genDir)), ...tsconfig, include: [".", ...include.map(rel)] }, null, 2)
  )
  const types = await typecheck({ tsconfig: config, genDir, srcDirs: [srcDir] })
  return { compile, types }
}

export const format = (e, from = process.cwd()) =>
  `${path.relative(from, e.file)}:${e.line ?? "?"}  ${e.code ? `${e.code} ` : ""}${e.message}${e.detail ? `\n    ${e.detail}` : ""}${e.source ? `\n    > ${e.source}` : ""}`

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args[0] === "-p" && args[1]) {
    // a plain project: TypeScript's errors outside node_modules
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
}
