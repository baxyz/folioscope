// SPDX-License-Identifier: AGPL-3.0-or-later
// Test helper: serves the built site (`vitepress build` first).
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../.vitepress/dist/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};

/** The built site as a host serves it: clean URLs, a 404 page. */
export const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url!, "http://x").pathname));
  for (const file of [path, `${path}.html`, join(path, "index.html")]) {
    try {
      const body = readFileSync(join(dist, file));
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(body);
      return;
    } catch {
      // The next candidate.
    }
  }
  res.writeHead(404, { "content-type": "text/html" }).end(readFileSync(join(dist, "404.html")));
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as { port: number };
export const origin = `http://127.0.0.1:${port}`;
