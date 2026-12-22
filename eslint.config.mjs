import { defineConfig, globalIgnores } from "eslint/config";
import next from "@next/eslint-plugin-next";
import accessibility from "eslint-plugin-jsx-a11y";
import typescript from "typescript-eslint";

export default defineConfig([
  ...typescript.configs.recommended,
  next.configs["core-web-vitals"],
  accessibility.flatConfigs.recommended,
  globalIgnores([".local/**", ".next/**", "next-env.d.ts", "playwright-report/**", "test-results/**"]),
]);
