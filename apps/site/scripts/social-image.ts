// SPDX-License-Identifier: AGPL-3.0-or-later
// Draws the pictures other sites and systems show for this one, from public/logo.svg and the home
// page's own demo: og.png (link previews, 1200 × 630), apple-touch-icon.png and icon-192.png.
// They are committed: run `pnpm --filter @folioscope/site social-image` after changing the logo,
// the tagline or the demo.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { firefox } from "playwright";

const site = new URL("../public/", import.meta.url);
const dataUrl = (path: string, type: string) =>
  `data:${type};base64,${readFileSync(new URL(path, site)).toString("base64")}`;
const out = (name: string) => fileURLToPath(new URL(name, site));

const logo = dataUrl("logo.svg", "image/svg+xml");
const screen = dataUrl("folio/smart-animate.folio/poster.webp", "image/webp");
const inter = dataUrl("../../../fixtures/fonts/Inter-Latin.ttf", "font/ttf");

const browser = await firefox.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html><meta charset="utf-8">
<style>
  @font-face { font-family: Inter; src: url("${inter}"); font-weight: 100 900; }
  body {
    margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative;
    font-family: Inter, sans-serif; color: #1f2430;
    background: linear-gradient(120deg, #ffffff 45%, #dfe4ff);
  }
  main { position: absolute; left: 72px; top: 96px; width: 690px; }
  header { display: flex; align-items: center; gap: 22px; font-size: 44px; font-weight: 700; color: #3451b2; }
  header img { width: 76px; }
  h1 { margin: 44px 0 26px; font-size: 76px; line-height: 1.05; letter-spacing: -0.03em; }
  p { margin: 0; font-size: 31px; line-height: 1.45; color: #4b5263; }
  .phone {
    position: absolute; right: 88px; top: 64px; width: 280px; border: 11px solid #111827;
    border-radius: 46px; box-shadow: 0 30px 80px rgb(37 99 235 / 0.35); background: #fff;
  }
</style>
<main>
  <header><img src="${logo}" alt="">Folioscope</header>
  <h1>Flip through your prototypes.</h1>
  <p>Play .fig, .sketch, .xd and .penpot prototypes on your own site, with one tag.</p>
</main>
<img class="phone" src="${screen}" alt="">`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out("og.png") });

  for (const [name, size] of [
    ["apple-touch-icon.png", 180],
    ["icon-192.png", 192],
  ] as const) {
    await page.setViewportSize({ width: size, height: size });
    // Square corners: the system that shows the icon rounds them.
    await page.setContent(`<!doctype html>
<style>body { margin: 0; background: #3451b2; } img { display: block; width: ${size}px; }</style>
<img src="${logo}" alt="">`);
    await page.screenshot({ path: out(name) });
  }
} finally {
  await browser.close();
}
