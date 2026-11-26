import effectUiSfc from "@effect-ui-sfc/vite-plugin"
import { defineConfig } from "vite-plus"

export default defineConfig({
  plugins: [effectUiSfc()],
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    globalSetup: ["@effect-ui-sfc/compiler/vitest-setup"]
  }
})
