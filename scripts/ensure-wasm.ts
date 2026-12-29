// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs before `pnpm run build`: the site ships the full player, which needs the WebAssembly bake
// (packages/folioscope/wasm/, not committed). Where it is missing:
// - on Cloudflare Workers Builds (`WORKERS_CI`), whose image has no Rust, it installs the
//   toolchain of rust-toolchain.toml and the pinned wasm-bindgen, then builds it;
// - elsewhere, it builds it when cargo and wasm-bindgen are there, else warns: the site then
//   builds without it, and its Playground and raw-file demos cannot bake.
import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const wasm = join(repo, "packages/folioscope/wasm/folioscope_wasm_bg.wasm");

/**
 * SHA-256 of the wasm-bindgen release archive this script downloads, by version. The build runs
 * that binary, so it must be the very file that was pinned. A new version pinned in
 * crates/folioscope-wasm/Cargo.toml needs its line here: the release publishes the hash next to
 * the archive, as `<archive>.sha256sum` (packages/folioscope/test/package.test.ts checks there
 * is one).
 */
const WASM_BINDGEN_SHA256: Record<string, string> = {
  "0.2.129": "82d12bb940e2d4e72e0d5605387fc1b8ca179044e012b620f0ce4e7440e8320e",
};

/** Whether `command` is installed and runs. */
const has = (command: string) => {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

const buildWasm = () =>
  execFileSync("node", [join(repo, "packages/folioscope/scripts/build-wasm.ts")], {
    stdio: "inherit",
  });

if (existsSync(wasm)) {
  console.log("ensure-wasm: the WebAssembly bake is built");
} else if (process.env.WORKERS_CI) {
  const cargoBin = join(homedir(), ".cargo/bin");
  process.env.PATH = `${cargoBin}:${process.env.PATH}`;
  if (!has("cargo")) {
    console.log("ensure-wasm: installing Rust");
    // The toolchain itself (version, wasm32 target) comes from rust-toolchain.toml.
    execSync(
      "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none",
      { stdio: "inherit" },
    );
    // No argument: the toolchain rust-toolchain.toml names, with its wasm32 target.
    execFileSync("rustup", ["toolchain", "install"], { stdio: "inherit", cwd: repo });
  }
  if (!has("wasm-bindgen")) {
    const version = /wasm-bindgen = "=([\d.]+)"/.exec(
      readFileSync(join(repo, "crates/folioscope-wasm/Cargo.toml"), "utf8"),
    )![1]!;
    const name = `wasm-bindgen-${version}-x86_64-unknown-linux-musl`;
    console.log(`ensure-wasm: installing ${name}`);
    const dir = mkdtempSync(join(tmpdir(), "wasm-bindgen-"));
    const archive = join(dir, `${name}.tar.gz`);
    execFileSync(
      "curl",
      [
        "-sSfL",
        "--proto",
        "=https",
        "-o",
        archive,
        `https://github.com/rustwasm/wasm-bindgen/releases/download/${version}/${name}.tar.gz`,
      ],
      { stdio: "inherit" },
    );
    const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
    if (sha256 !== WASM_BINDGEN_SHA256[version]) {
      throw new Error(
        `ensure-wasm: ${name}.tar.gz is not the archive pinned in scripts/ensure-wasm.ts (SHA-256 ${sha256})`,
      );
    }
    execFileSync("tar", ["-xzf", archive, "-C", dir], { stdio: "inherit" });
    execFileSync("install", ["-m", "755", join(dir, name, "wasm-bindgen"), cargoBin]);
  }
  buildWasm();
} else if (has("cargo") && has("wasm-bindgen")) {
  buildWasm();
} else {
  console.warn(
    "ensure-wasm: no WebAssembly bake, and no cargo or wasm-bindgen to build it: the site's Playground will not bake",
  );
}
