import { defineConfig } from "vite-plus"

// Generated code and the fixtures whose line numbers the tests assert are
// neither formatted nor linted: moving a line would move a claim.
const generated = ["**/gen/**", "**/.gen/**", "**/dist/**", "vendor/**", "**/node_modules/**"]
const lineExact = ["packages/compiler/test/fixtures/**", "packages/jsx-runtime/test/cases/**"]

export default defineConfig({
  fmt: {
    semi: false,
    singleQuote: false,
    trailingComma: "none",
    arrowParens: "always",
    printWidth: 120,
    ignorePatterns: [...generated, ...lineExact, "bun.lock"]
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    ignorePatterns: [...generated, ...lineExact],
    overrides: [
      // In a single-file component a declaration can be compiled meaning, such
      // as a composable instance kept for its effects.
      { files: ["**/*.ui.tsx", "**/*.use.tsx"], rules: { "no-unused-vars": "off" } }
    ]
  },
  run: {
    cache: true
  },
  test: {
    projects: ["apps/*", "packages/*"]
  }
})
