import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@nuvortiq/shared": path.resolve(__dirname, "packages/shared/src/index.ts"),
      "@nuvortiq/ai": path.resolve(__dirname, "apps/ai/src/index.ts"),
      "@nuvortiq/api": path.resolve(__dirname, "apps/api/src/index.ts"),
      "@nuvortiq/web": path.resolve(__dirname, "apps/web/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    passWithNoTests: false,
  },
});
