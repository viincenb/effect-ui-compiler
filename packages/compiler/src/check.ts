/**
 * Type-checks generated code with tsrs (TypeScript 7 ported to Rust) and
 * reports each diagnostic at its .ui.tsx source line, through the source map
 * the compiler writes beside each generated file. (A real tool would show them
 * in the editor, through a TypeScript-Go or Volar plugin.)
 */
import { execFile } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { promisify } from "node:util"
import { decodedMappings, TraceMap } from "@jridgewell/trace-mapping"
import { compileDir, type CompileError } from "./compile.ts"

const require = createRequire(import.meta.url)
// tsrs reports the same errors at the same lines as tsc 7.0.2 on every set
// here (see .notes/RESEARCH.md, T1).
const tsrs = path.join(path.dirname(require.resolve("tsrs/package.json")), "bin", "tsrs")

export interface TypeError {
  readonly file: string
  readonly line: number | undefined
  readonly code: string
  readonly message: string
  readonly detail: string | undefined
  readonly source: string | undefined
}

/**
 * The source line a generated position comes from: the source of the nearest
 * mapping at or before it (as the nearest `/*@L<n>*\/` marker was, before
 * source maps). Lines and columns are 1-based, as tsrs reports them.
 */
export function sourceLine(map: TraceMap, line: number, column: number): number | undefined {
  const lines = decodedMappings(map)
  for (let l = Math.min(line - 1, lines.length - 1); l >= 0; l--) {
    const segs = lines[l]!
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i]!
      if (s.length >= 4 && (l < line - 1 || s[0] <= column - 1)) return s[2]! + 1
    }
  }
  return undefined
}

/**
 * Runs tsrs on `tsconfig` and returns its errors outside node_modules, with
 * absolute paths. Errors in generated files under `genDir` are mapped back to
 * the file of `srcDirs` they came from: a .ui.ts through its source map, any
 * other copied file at its own line.
 */
export async function typecheck(options: {
  readonly tsconfig: string
  readonly genDir?: string
  readonly srcDirs?: ReadonlyArray<string>
}): Promise<Array<TypeError>> {
  const { tsconfig, genDir, srcDirs = [] } = options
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
    output = (e as { stdout?: string }).stdout ?? ""
    if (!output) throw e
  }
  const gen = genDir && path.resolve(genDir)
  const maps = new Map<string, TraceMap | undefined>()
  const mapOf = (file: string) => {
    if (!maps.has(file)) {
      const p = `${file}.map`
      maps.set(file, fs.existsSync(p) ? new TraceMap(fs.readFileSync(p, "utf8")) : undefined)
    }
    return maps.get(file)
  }
  const lines = output.split("\n")
  const reported: Array<TypeError> = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(lines[i]!)
    if (!m) continue
    const [, rel, line, col, code, message] = m as unknown as [string, string, string, string, string, string]
    const detail: Array<string> = []
    while (lines[i + 1]?.startsWith(" ")) detail.push(lines[++i]!.trim())
    const file = path.resolve(cwd, rel)
    if (file.split(path.sep).includes("node_modules")) continue // the library's own sources
    let srcFile = file
    let src: number | undefined = Number(line)
    if (gen && file.startsWith(gen + path.sep)) {
      const inGen = path.relative(gen, file)
      srcFile =
        srcDirs.map((d) => path.resolve(d, inGen.replace(/\.ui\.ts$/, ".ui.tsx"))).find((p) => fs.existsSync(p)) ?? file
      const map = file.endsWith(".ui.ts") ? mapOf(file) : undefined
      if (map) src = sourceLine(map, Number(line), Number(col))
    }
    const source =
      src && fs.existsSync(srcFile) ? fs.readFileSync(srcFile, "utf8").split("\n")[src - 1]?.trim() : undefined
    reported.push({ file: srcFile, line: src, code, message, detail: detail.at(-1), source })
  }
  return reported
}

/** The nearest tsconfig.base.json at or above `dir`. */
export function findBaseConfig(dir: string): string {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const p = path.join(d, "tsconfig.base.json")
    if (fs.existsSync(p)) return p
    if (path.dirname(d) === d) throw new Error(`no tsconfig.base.json above ${dir}`)
  }
}

/**
 * Compiles `srcDir` into `genDir` (emptied first), writes `genDir/tsconfig.json`
 * including the generated code and `include` (dirs or files, relative to the
 * current directory), and type-checks it.
 */
export async function compileAndCheck(options: {
  readonly srcDir: string
  readonly genDir: string
  readonly include?: ReadonlyArray<string>
}): Promise<{ compile: Array<CompileError>; types: Array<TypeError> }> {
  const { srcDir, genDir, include = [] } = options
  fs.rmSync(genDir, { recursive: true, force: true })
  const compile = compileDir(srcDir, genDir)
  const config = path.join(genDir, "tsconfig.json")
  const rel = (p: string) => path.relative(genDir, path.resolve(p)) || "."
  fs.writeFileSync(
    config,
    JSON.stringify({ extends: rel(findBaseConfig(genDir)), include: [".", ...include.map(rel)] }, null, 2)
  )
  const types = await typecheck({ tsconfig: config, genDir, srcDirs: [srcDir] })
  return { compile, types }
}

export const format = (e: CompileError | TypeError, from = process.cwd()): string => {
  const t = e as Partial<TypeError>
  return `${path.relative(from, e.file)}:${e.line ?? "?"}  ${t.code ? `${t.code} ` : ""}${e.message}${t.detail ? `\n    ${t.detail}` : ""}${t.source ? `\n    > ${t.source}` : ""}`
}
