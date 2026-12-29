// SPDX-License-Identifier: AGPL-3.0-or-later
// The comparison page, on the built site (`vitepress build` first), in Chromium and Firefox: Play
// shows the baked prototype and counts what it fetched, and plays again. Figma's side is not
// loaded: it needs Figma, so its requests are refused.
import { chromium, firefox } from "playwright";
import { origin, server } from "./serve.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

for (const engine of [chromium, firefox]) {
  const name = engine.name();
  const browser = await engine.launch();
  const page = await browser.newPage();
  await page.route(/figma\.com/, (route) => route.abort());
  try {
    await page.goto(`${origin}/comparison`);
    for (const round of [1, 2]) {
      await page.locator(".compare .play").click();
      await page.waitForFunction(
        () => document.querySelector<HTMLElement>('.side[data-side="folioscope"]')?.dataset.bytes,
        undefined,
        { timeout: 60_000 },
      );
      const bytes = Number(
        await page.locator('.side[data-side="folioscope"]').getAttribute("data-bytes"),
      );
      if (round === 1 && !(bytes > 10_000)) fail(`the .folio side counted ${bytes} bytes`);
      if (round === 2 && !(await page.locator(".compare .again").isVisible())) {
        fail("playing again does not say the screens come from the cache");
      }
    }
    console.log(
      `✓ comparison (${name}): Play shows the baked prototype and counts its data, again and again`,
    );
  } finally {
    await browser.close();
  }
}
server.close();
