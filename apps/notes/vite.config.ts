import effectUiSfc from "@effect-ui-sfc/vite-plugin"
import { defineConfig } from "vite-plus"
import { notesApi } from "./api.ts"

export default defineConfig({
  plugins: [effectUiSfc(), notesApi()],
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    globalSetup: ["@effect-ui-sfc/compiler/vitest-setup"]
  }
})
