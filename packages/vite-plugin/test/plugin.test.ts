import effectUiSfc from "@effect-ui-sfc/vite-plugin"
import path from "node:path"
import { createServer, type ViteDevServer } from "vite-plus"
import { afterAll, beforeAll, expect, it } from "vite-plus/test"

const repo = path.resolve(import.meta.dirname, "../../..")
let server: ViteDevServer

beforeAll(async () => {
  server = await createServer({
    configFile: false,
    root: path.join(repo, "apps/shop"),
    logLevel: "silent",
    plugins: [effectUiSfc()],
    server: { middlewareMode: true, hmr: false }
  })
})
afterAll(() => server.close())

it("compiles a .ui.tsx module to builder code", async () => {
  const result = await server.transformRequest("/src/Counter.ui.tsx")
  expect(result?.code).toContain("Html.component(")
  expect(result?.code).not.toContain("@effect/ui-sfc")
  // the compiler's source map reaches Vite: the module maps back to its .ui.tsx
  const map = result?.map as { sources: Array<string>; mappings: string } | null
  expect(map?.sources.some((s) => s.endsWith("Counter.ui.tsx"))).toBe(true)
  expect(map?.mappings.length).toBeGreaterThan(0)
})

it("resolves the compiler's X.ui.ts imports to the .ui.tsx beside them", async () => {
  const result = await server.transformRequest("/src/main.ts")
  expect(result?.code).toMatch(/\/src\/Page\.ui\.tsx/)
})

it("expands composables", async () => {
  const s = await createServer({
    configFile: false,
    root: path.join(repo, "apps/composables"),
    logLevel: "silent",
    plugins: [effectUiSfc()],
    server: { middlewareMode: true, hmr: false }
  })
  try {
    const result = await s.transformRequest("/src/NotesList.ui.tsx")
    expect(result?.code).toContain("notes_page")
  } finally {
    await s.close()
  }
})

it("reports compiler errors at the source line", async () => {
  const s = await createServer({
    configFile: false,
    root: path.join(repo, "packages/compiler/test/fixtures/v1-sfc"),
    logLevel: "silent",
    plugins: [effectUiSfc()],
    server: { middlewareMode: true, hmr: false }
  })
  try {
    await expect(s.transformRequest("/Mutate.ui.tsx")).rejects.toThrow(/Mutate\.ui\.tsx:7:/)
  } finally {
    await s.close()
  }
})
