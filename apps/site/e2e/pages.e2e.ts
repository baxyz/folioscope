// SPDX-License-Identifier: AGPL-3.0-or-later
// Every page of the built site (`vitepress build` first), in Firefox: it fits a phone's width and
// says what a link to it shows. Then the Playground: its example plays, a file without a prototype
// says so.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { firefox } from "playwright";
import { origin, server } from "./serve.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const browser = await firefox.launch();
try {
  const phone = await browser.newPage({ viewport: { width: 360, height: 740 } });
  const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
  if (paths.length < 10) fail(`the sitemap lists ${paths.length} pages`);
  for (const path of paths) {
    await phone.goto(`${origin}${path}`);
    // The menu shows once the page is alive: what scripts add is measured too.
    await phone.waitForTimeout(500);
    const { over, image, canonical } = await phone.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      image: document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content,
      canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href,
    }));
    if (over > 0) fail(`${path} is ${over} px wider than a phone`);
    if (!image) fail(`${path} has no picture to share`);
    if (new URL(canonical ?? "http://none/none").pathname !== path) {
      fail(`${path} says its address is ${canonical}`);
    }
    const picture = await fetch(`${origin}${new URL(image!).pathname}`);
    if (!picture.ok) fail(`${image} does not exist`);
  }
  console.log(`✓ pages: the ${paths.length} pages fit a phone and have what a shared link shows`);
  await phone.close();

  const page = await browser.newPage();
  await page.goto(`${origin}/playground`);
  await page.locator(".playground .sample button").click();
  await page.locator(".playground .drop", { hasText: "playing" }).waitFor({ timeout: 60_000 });
  const frame = page.locator('.playground folioscope-player .frame[aria-label="Home"]');
  await frame.locator('button[aria-label="Open"]').click();
  await page
    .locator('.playground folioscope-player .frame[aria-label="Details"]')
    .waitFor({ timeout: 10_000 });
  if (await page.locator(".playground .missing").isVisible()) fail("the example lacks a font");
  console.log("✓ playground: the example plays, with its font");

  // The .sketch fixture without its flow's start: screens, no prototype.
  const files = unzipSync(
    readFileSync(
      fileURLToPath(new URL("../../../fixtures/sketch/navigation.sketch", import.meta.url)),
    ),
  );
  for (const [path, bytes] of Object.entries(files)) {
    if (!path.endsWith(".json")) continue;
    files[path] = strToU8(strFromU8(bytes).replace(/"isFlowHome":\s*true/g, '"isFlowHome":false'));
  }
  await page.locator(".playground .drop input").setInputFiles({
    name: "still.sketch",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(zipSync(files)),
  });
  await page.locator(".playground .still").waitFor({ timeout: 60_000 });
  console.log("✓ playground: a file without a prototype says so");
} finally {
  await browser.close();
  server.close();
}
