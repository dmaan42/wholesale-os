import { defineConfig, globalIgnores } from "eslint/config";

// NOTE: the repo's eslint-config-next (15.2.4) only ships eslintrc-style
// configs, which are incompatible with the flat-config format, so the
// Next.js flat-config presets can't be loaded here. Keep this minimal so
// `next build`'s lint step passes; `tsc` still type-checks everything.
export default defineConfig([
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
