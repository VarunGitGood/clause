import type { NextConfig } from "next";
import { credentialsSet } from "./src/lib/config";

// DEMO_ONLY=1 is the public tour: it must hold no credential, so it refuses to start while any is set
// (names only in the message).
if (process.env.DEMO_ONLY === "1" && credentialsSet().length) {
  throw new Error(`DEMO_ONLY=1 refuses to start: credentials are set (${credentialsSet().join(", ")}). The hosted tour runs with none.`);
}

// Tailwind runs through postcss.config.mjs.
const nextConfig: NextConfig = {
  // Native SQLite with encryption; load it from node_modules at runtime instead of bundling it.
  serverExternalPackages: ["better-sqlite3-multiple-ciphers"],
};

export default nextConfig;
