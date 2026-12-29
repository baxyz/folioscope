// SPDX-License-Identifier: AGPL-3.0-or-later
// The demos page, on the built site (`vitepress build` first), in Chromium: every demo of the
// gallery loads its prototype, the address keeps the one picked, and the clickable areas can be
// shown.
import { chromium } from "playwright";
import { origin, server } from "./serve.ts";

const browser = await chromium.launch();
const page = await browser.newPage();
const fail = (message: string): never => {
  throw new Error(message);
};
/** Waits for the gallery's player to show a frame. */
const played = () =>
  page.waitForFunction(
    () =>
      (document.querySelector(".gallery folioscope-player") as { frame?: unknown } | null)?.frame,
    undefined,
    { timeout: 30_000 },
  );

try {
  await page.goto(`${origin}/demos`);
  await played();
  const items = page.locator(".gallery .list .item");
  const count = await items.count();
  for (let i = 0; i < count; i++) {
    const item = items.nth(i);
    const name = (await item.locator(".name").textContent())!;
    await item.click();
    await played().catch(() => fail(`the demo “${name}” did not play`));
  }
  console.log(`✓ demos: each of the ${count} demos plays`);

  await page.goto(`${origin}/demos#smart-animate`);
  await played();
  const title = await page.locator(".gallery .head h2").textContent();
  if (title !== "Smart animate") fail(`#smart-animate opened “${title}”`);
  await page.locator(".gallery .item", { hasText: "Overlays" }).click();
  if (!page.url().endsWith("#overlay")) fail(`picking a demo left the address at ${page.url()}`);
  console.log("✓ demos: the address opens a demo and keeps the one picked");

  await page.locator(".gallery .toggle input").check();
  await played();
  const hotspots = await page.locator(".gallery folioscope-player").getAttribute("hotspots");
  if (hotspots !== "always") fail(`the toggle set hotspots to ${hotspots}`);
  console.log("✓ demos: the clickable areas can be shown");
} finally {
  await browser.close();
  server.close();
}
