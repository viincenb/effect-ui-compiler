import { defineConfig } from "vite-plus"

export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "@effect-ui-sfc/jsx-runtime" } },
  test: { include: ["test/**/*.test.{ts,tsx}"], environment: "node", testTimeout: 120_000 }
})
