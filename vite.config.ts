import { defineConfig } from "vite-plus"
import solid from "vite-plugin-solid"

export default defineConfig({
  base: "./",
  plugins: [solid()],
  fmt: {
    semi: false,
    printWidth: 80,
    ignorePatterns: [
      "public/guide-images/**",
      "src/data/*.json",
      "tests/__snapshots__/**",
    ],
  },
  lint: {
    ignorePatterns: ["dist/**", "public/guide-images/**"],
    options: { typeAware: true, typeCheck: true },
  },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
  staged: { "*": "vp check --no-error-on-unmatched-pattern" },
})
