// SPDX-License-Identifier: AGPL-3.0-or-later
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
// oxlint-disable-next-line vite-plus/prefer-vite-plus-imports
import { build, createLogger, createServer } from "vite";
import { folioscope, type FolioscopeOptions } from "../src/vite/index.ts";

const fixture = fileURLToPath(new URL("../../../fixtures/figma/navigation.fig", import.meta.url));
/** Another design file, with other screens. */
const other = fileURLToPath(new URL("../../../fixtures/figma/overlay.fig", import.meta.url));
const wasmBuilt = existsSync(
  fileURLToPath(new URL("../wasm/folioscope_wasm_bg.wasm", import.meta.url)),
);

/** A site with one design file; the plugin bakes it into /folio/app.folio/. */
function site(): string {
  const root = mkdtempSync(join(tmpdir(), "folioscope-vite-"));
  mkdirSync(join(root, "designs"));
  cpSync(fixture, join(root, "designs/app.fig"));
  writeFileSync(
    join(root, "index.html"),
    '<folioscope-player src="/folio/app.folio"></folioscope-player>',
  );
  return root;
}

// Needs the WebAssembly bake: `pnpm --filter folioscope build:wasm` (CI builds it in the e2e job).
describe.skipIf(!wasmBuilt)("folioscope/vite", () => {
  test("bakes design files into the build output, then reuses the cache", async () => {
    const root = site();
    const config = {
      root,
      logLevel: "silent" as const,
      plugins: [folioscope({ include: "designs/*.fig" })],
    };
    await build(config);

    const indexPath = join(root, "dist/folio/app.folio/index.json");
    const raw = readFileSync(indexPath, "utf8");
    const index = JSON.parse(raw);
    expect(index.pages[0].frames.map((f: { name: string }) => f.name)).toEqual(["Home", "Details"]);
    // A flat screen is served as its SVG (docs/spec/bake.md).
    const layer = index.pages[0].frames[0].layers[0];
    expect(layer.format).toBe("svg");
    expect(existsSync(join(root, `dist/folio/app.folio/layers/${layer.src}.svg`))).toBe(true);

    // The second build reads the cache instead of baking again.
    const started = performance.now();
    await build(config);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(readFileSync(indexPath, "utf8")).toBe(raw);
  });

  test("keeps every layer a raster image with svg: false", async () => {
    const root = site();
    await build({
      root,
      logLevel: "silent",
      plugins: [folioscope({ include: "designs/*.fig", svg: false })],
    });
    const index = JSON.parse(readFileSync(join(root, "dist/folio/app.folio/index.json"), "utf8"));
    const layer = index.pages[0].frames[0].layers[0];
    expect(layer.format).toBe("webp");
    expect(existsSync(join(root, `dist/folio/app.folio/layers/${layer.src}@2x.webp`))).toBe(true);
  });

  test("serves baked files in dev", async () => {
    const root = site();
    const server = await createServer({
      root,
      logLevel: "silent",
      server: { port: 0, host: "127.0.0.1" },
      plugins: [folioscope({ include: "designs/*.fig" })],
    });
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      const response = await fetch(`${url}folio/app.folio/index.json`);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect((await response.json()).folio).toBe(1);
      expect((await fetch(`${url}folio/missing.folio/index.json`)).status).toBe(404);
    } finally {
      await server.close();
    }
  });

  test("serves baked files in dev under the site's base", async () => {
    const root = site();
    const server = await createServer({
      root,
      base: "/docs/",
      logLevel: "silent",
      server: { port: 0, host: "127.0.0.1" },
      plugins: [folioscope({ include: "designs/*.fig" })],
    });
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      expect(url.endsWith("/docs/")).toBe(true);
      // Where a build puts it: dist/folio/, served under the base.
      const response = await fetch(`${url}folio/app.folio/index.json`);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect((await response.json()).folio).toBe(1);
      expect((await fetch(`${url}folio/missing.folio/index.json`)).status).toBe(404);
      // An address that is not one leaves the answer to Vite, without failing.
      expect((await fetch(`${url}folio/%E0%A4%A.folio/index.json`)).status).not.toBe(500);
    } finally {
      await server.close();
    }
  });

  test("serves a design file added while the dev server runs", async () => {
    const root = site();
    const server = await createServer({
      root,
      logLevel: "silent",
      server: { port: 0, host: "127.0.0.1" },
      plugins: [folioscope({ include: "designs/*.fig" })],
    });
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      expect((await fetch(`${url}folio/later.folio/index.json`)).status).toBe(404);
      const later = join(root, "designs/later.fig");
      cpSync(fixture, later);
      // Told to the watcher here, not left to the file system: how long a watcher takes to
      // notice a new file varies from a machine to another.
      server.watcher.emit("add", later);
      expect((await fetch(`${url}folio/later.folio/index.json`)).status).toBe(200);
    } finally {
      await server.close();
    }
  });

  test("bakes a design file again when it changes during a watched build", async () => {
    const root = site();
    const watcher = (await build({
      root,
      logLevel: "silent",
      build: { watch: {} },
      plugins: [folioscope({ include: "designs/*.fig" })],
    })) as unknown as { close(): Promise<void> };
    /** The names of the screens in the build's output; none while a build is writing it. */
    const names = (): string[] => {
      try {
        const index = JSON.parse(
          readFileSync(join(root, "dist/folio/app.folio/index.json"), "utf8"),
        ) as { pages: { frames: { name: string }[] }[] };
        return index.pages[0]!.frames.map((f) => f.name);
      } catch {
        return [];
      }
    };
    try {
      await expect.poll(names, { timeout: 10_000 }).toEqual(["Home", "Details"]);
      // Saved again until the build has it: a watcher takes a moment to watch a file, and a
      // change made before that is not seen.
      await expect
        .poll(
          () => {
            cpSync(other, join(root, "designs/app.fig"));
            return names();
          },
          { timeout: 10_000, interval: 250 },
        )
        .toEqual(["Home", "Menu", "Menu, more"]);
    } finally {
      await watcher.close();
    }
  }, 30_000);

  test("reads the fonts given, and bakes with them", async () => {
    const root = site();
    cpSync(
      fileURLToPath(new URL("../../../fixtures/fonts/", import.meta.url)),
      join(root, "fonts"),
      {
        recursive: true,
      },
    );
    await build({
      root,
      logLevel: "silent",
      plugins: [folioscope({ include: "designs/*.fig", fonts: "fonts" })],
    });
    expect(existsSync(join(root, "dist/folio/app.folio/index.json"))).toBe(true);
  });

  test("passes what the fonts option says about its fonts", async () => {
    const root = site();
    cpSync(
      fileURLToPath(new URL("../../../fixtures/fonts/", import.meta.url)),
      join(root, "fonts"),
      { recursive: true },
    );
    cpSync(
      fileURLToPath(new URL("../../../fixtures/xd/text.xd", import.meta.url)),
      join(root, "designs/text.xd"),
    );
    const warnings: string[] = [];
    const bake = (fonts?: FolioscopeOptions["fonts"]) =>
      build({
        root,
        logLevel: "warn",
        customLogger: { ...createLogger("silent"), warn: (message) => warnings.push(message) },
        plugins: [folioscope({ include: "designs/text.xd", fonts, cacheDir: "cache" })],
      });
    await bake();
    expect(warnings.join()).toContain("no font for Inter Regular");

    warnings.length = 0;
    await bake({ src: "fonts", family: "Brand", match: ["SF Pro*"], weight: 400, italic: false });
    expect(warnings).toEqual([]);
    expect(existsSync(join(root, "dist/folio/text.folio/index.json"))).toBe(true);
  });

  test("refuses two designs served under the same name", async () => {
    const root = site();
    mkdirSync(join(root, "other"));
    cpSync(fixture, join(root, "other/app.fig"));
    await expect(build({ root, logLevel: "silent", plugins: [folioscope()] })).rejects.toThrow(
      /both be served as app\.folio/,
    );
  });
});
