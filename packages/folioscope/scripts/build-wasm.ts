// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds the WebAssembly bake (crates/folioscope-wasm) into wasm/, for folioscope/vite and the
// full player (docs/architecture.md). Needs Rust with the wasm32-unknown-unknown target and
// wasm-bindgen-cli at the version pinned in crates/folioscope-wasm/Cargo.toml: the generated glue
// only works with the wasm-bindgen crate of the same version. The lite player does not need it.
// Then writes THIRD-PARTY-LICENSES.md: the licences of the crates that binary is made of.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const out = fileURLToPath(new URL("../wasm/", import.meta.url));
const target = `${repo}target/wasm-simd`;

execFileSync(
  "cargo",
  [
    "build",
    "--release",
    "-p",
    "folioscope-wasm",
    "--target",
    "wasm32-unknown-unknown",
    "--target-dir",
    target,
  ],
  // Built with WebAssembly SIMD (docs/spec/bake.md).
  { stdio: "inherit", env: { ...process.env, RUSTFLAGS: "-C target-feature=+simd128" } },
);
execFileSync(
  "wasm-bindgen",
  [
    "--target",
    "web",
    "--out-dir",
    out,
    `${target}/wasm32-unknown-unknown/release/folioscope_wasm.wasm`,
  ],
  { stdio: "inherit" },
);
execFileSync("node", [fileURLToPath(new URL("./third-party.ts", import.meta.url))], {
  stdio: "inherit",
});
