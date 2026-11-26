/**
 * Vite plugin: compiles `.ui.tsx` single-file components to Effect UI builder
 * code on the fly, with the composables (`.use.tsx`) they use expanded in.
 *
 *   import effectUiSfc from "@effect-ui-sfc/vite-plugin"
 *   export default defineConfig({ plugins: [effectUiSfc()] })
 *
 * The compiler's output imports other components as `X.ui.ts` (what it would
 * write next to them), and hand-written modules do the same, so an import of
 * a `.ui.ts` that doesn't exist resolves to the `.ui.tsx` beside it.
 */
import fs from "node:fs"
import path from "node:path"
import { compileFile, SfcError } from "@effect-ui-sfc/compiler"
import type { Plugin } from "vite-plus"

const clean = (id: string) => id.split("?")[0]!

/** The .use.tsx files a source expands, transitively: they aren't imported by the output, so they're watched. */
function composablesOf(file: string, text: string, seen = new Set<string>()): Set<string> {
  for (const [, spec] of text.matchAll(/from\s+["'](\.{1,2}\/[^"']+\.use\.tsx)["']/g)) {
    const dep = path.resolve(path.dirname(file), spec!)
    if (seen.has(dep) || !fs.existsSync(dep)) continue
    seen.add(dep)
    composablesOf(dep, fs.readFileSync(dep, "utf8"), seen)
  }
  return seen
}

/** Resolves `X.ui.ts` to `X.ui.tsx` when only the source exists. */
function resolveUi(source: string, importer: string | undefined): string | null {
  if (!importer || !source.startsWith(".") || !source.endsWith(".ui.ts")) return null
  const file = path.resolve(path.dirname(clean(importer)), source)
  if (fs.existsSync(file)) return null
  return fs.existsSync(file + "x") ? file + "x" : null
}

export default function effectUiSfc(): Plugin {
  return {
    name: "effect-ui-sfc",
    enforce: "pre",
    // Vite's dependency scan reads sources with its own bundler, without this
    // plugin: give it the compiled modules too, so it finds their imports.
    config: () => ({
      optimizeDeps: {
        rolldownOptions: {
          plugins: [
            {
              name: "effect-ui-sfc:scan",
              resolveId: resolveUi,
              transform: (code: string, id: string) =>
                clean(id).endsWith(".ui.tsx") ? { code: compileFile(clean(id), code).code, moduleType: "ts" } : null
            }
          ]
        }
      }
    }),
    resolveId: resolveUi,
    transform(code: string, id: string) {
      const file = clean(id)
      if (!file.endsWith(".ui.tsx")) return null
      for (const dep of composablesOf(file, code)) this.addWatchFile(dep)
      try {
        const { code: out, map } = compileFile(file, code)
        return { code: out, map, moduleType: "ts" }
      } catch (e) {
        if (e instanceof SfcError) this.error(e.message)
        throw e
      }
    }
  }
}
