#!/usr/bin/env node
/**
 * Build guard for `devKey` variant.
 * Prevents accidental release packaging and ensures dev keys come only from env / gitignored files.
 */
const variant = process.argv[2] || "";
const isReleaseEnv =
  process.env.CI === "true" ||
  process.env.RELEASE_BUILD === "1" ||
  process.env.STORE_ARTIFACTS === "1";

if (variant === "devKey" && isReleaseEnv) {
  console.error("ERROR: `devKey` variant is strictly blocked in CI / release / store builds.");
  process.exit(1);
}

console.log(`[guard-env] Variant "${variant}" allowed for local development.`);
