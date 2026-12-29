// SPDX-License-Identifier: AGPL-3.0-or-later
// End-to-end: bakes fixtures of the four formats with the CLI and plays them through the built
// player, in Firefox or in the browser E2E_BROWSER names (webkit: Safari's engine). One scenario
// after another, in one page; each prints a `✓` line when it passes, and apps/site/data/features.ts
// names those lines as the proof of a feature (`e2e: …`), so rewording one means updating both.
// Run with `pnpm --filter folioscope test:e2e` after `vp pack` and `cargo build -p folioscope`.
import assert from "node:assert/strict";
import { chromium, firefox, webkit } from "playwright";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bakeFixtures, serve } from "./serve.ts";

const fixtures = fileURLToPath(new URL("../../../fixtures/", import.meta.url));

const site = bakeFixtures([
  "navigation",
  "flows-and-pages",
  "triggers",
  "overlay",
  "scroll",
  "components",
  "smart-animate",
  "sketch/navigation.sketch",
  "penpot/navigation.penpot",
  "xd/navigation.xd",
  "xd/scroll.xd",
  "sketch/scroll.sketch",
  "xd/overlay.xd",
]);
// Raw design files for the full player: one alone, one next to its baked .folio.
mkdirSync(join(site, "raw"));
copyFileSync(join(fixtures, "figma/navigation.fig"), join(site, "raw/navigation.fig"));
copyFileSync(join(fixtures, "figma/navigation.fig"), join(site, "navigation.fig"));
// A .sketch with text in two fonts it does not carry, and the font that can stand in for both.
copyFileSync(join(fixtures, "sketch/text.sketch"), join(site, "raw/text.sketch"));
mkdirSync(join(site, "fonts"));
copyFileSync(join(fixtures, "fonts/Inter-Latin.ttf"), join(site, "fonts/Inter-Latin.ttf"));
// The folder's manifest, as `folioscope fonts` writes it, and a stylesheet naming it Brand.
execFileSync(process.env.FOLIOSCOPE_CLI ?? join(fixtures, "../target/debug/folioscope"), [
  "fonts",
  join(site, "fonts"),
]);
writeFileSync(
  join(site, "fonts/fonts.css"),
  '@font-face { font-family: "Brand"; src: url("Inter-Latin.ttf") format("truetype"); font-weight: 700; }',
);
const server = await serve(
  site,
  (query) => `<!doctype html><meta charset="utf-8">
<script type="module" src="/player.mjs"></script>
${query.get("before") ?? ""}
<folioscope-player src="${query.get("src") ?? `/${query.get("folio")}.folio`}" ${query.has("controls") ? "controls" : ""} ${query.get("attributes") ?? ""} hotspots="${query.get("hotspots") ?? "on-miss"}" style="width: 375px">${query.get("children") ?? ""}</folioscope-player>`,
);

const engines = { chromium, firefox, webkit };
const engine = engines[(process.env.E2E_BROWSER ?? "firefox") as keyof typeof engines];
const browser = await engine.launch();
// A profile on disk, as a visitor has: in a private window, which is what `browser` opens, WebKit
// forgets the Cache API from one page to the next.
const profile = await engine.launchPersistentContext(mkdtempSync(join(tmpdir(), "folioscope-")), {
  viewport: { width: 375, height: 812 },
});
try {
  const tab = await profile.newPage();
  const errors: string[] = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(`${server.origin}/?folio=navigation`);

  // Settled on `name`: the only frame left once a transition is over.
  const settledOn = (name: string) =>
    tab.waitForFunction((name) => {
      const frames = document
        .querySelector("folioscope-player")
        ?.shadowRoot?.querySelectorAll(".stage > .frame");
      return frames?.length === 1 && frames[0]!.getAttribute("aria-label") === name;
    }, name);
  await settledOn("Home");
  console.log("✓ starts on the flow's first frame (Home)");

  await tab.locator('folioscope-player .frame button[aria-label="Open details"]').click();
  await settledOn("Details");
  console.log("✓ the hotspot navigates to Details, with its transition");

  await tab.locator('folioscope-player .frame button[aria-label="Back"]').click();
  await settledOn("Home");
  console.log("✓ the back hotspot returns to Home");

  await tab.locator('folioscope-player .frame button[aria-label="Open details"]').focus();
  await tab.keyboard.press("Enter");
  await settledOn("Details");
  await tab.keyboard.press("Escape");
  await settledOn("Home");
  console.log("✓ keyboard: Enter follows a hotspot, Escape goes back");

  await tab.goto(`${server.origin}/?folio=flows-and-pages&controls`);
  await settledOn("Sign up 1");
  const control = (label: string) =>
    tab.locator(`folioscope-player .controls [aria-label="${label}"]`);
  assert.equal(await control("Back").isDisabled(), true);
  await control("Flow").selectOption("Log in");
  await settledOn("Log in 1");
  await tab.locator('folioscope-player .frame button[aria-label="Next"]').click();
  await settledOn("Log in 2");
  assert.equal(await control("Back").isDisabled(), false);
  await control("Restart").click();
  await settledOn("Log in 1");
  await control("Page").selectOption("App");
  await settledOn("Dashboard");
  assert.equal(await control("Flow").isHidden(), true);
  console.log("✓ controls: flow and page pickers, restart, back state");

  // A slide moves the screen underneath a little too: both screens are animated.
  await tab.locator('folioscope-player .frame button[aria-label="Settings button"]').click();
  const animated = await tab.evaluate(() => {
    const frames = document
      .querySelector("folioscope-player")!
      .shadowRoot!.querySelectorAll(".stage > .frame");
    return [...frames].filter((f) => f.getAnimations().length > 0).length;
  });
  assert.equal(animated, 2, "the incoming and the outgoing screens both move");
  await settledOn("Settings");
  console.log("✓ slide in: the screen underneath moves a little too");

  // A framework builds the element, sets `controls`, then inserts it.
  await tab.goto(`${server.origin}/?folio=navigation`);
  await tab.evaluate(() => {
    const player = document.createElement("folioscope-player");
    player.id = "built";
    player.setAttribute("src", "/navigation.folio");
    player.setAttribute("controls", "");
    document.body.append(player);
  });
  assert.equal(
    await tab.locator("#built .controls").isVisible(),
    true,
    "controls set before the element is inserted show",
  );
  console.log("✓ controls: set before the element is inserted, they show");

  // A framework that sets attributes as properties (Vue does, when the element has the property)
  // must not break the element: controls, fit, preload, fonts.
  await tab.evaluate(() => {
    const player = document.createElement("folioscope-player") as unknown as HTMLElement &
      Record<string, unknown>;
    player.id = "framework";
    for (const [key, value] of Object.entries({
      controls: "",
      fit: "contain",
      preload: "all",
      fonts: "none",
    })) {
      if (key in player) player[key] = value;
      else player.setAttribute(key, value);
    }
    player.setAttribute("src", "/navigation.folio");
    document.body.append(player);
  });
  await tab.locator("#framework .stage > .frame").waitFor();
  assert.equal(await tab.locator("#framework .controls").isVisible(), true);
  console.log("✓ controls: properties set by a framework do not break the element");

  // A click beside every hotspot flashes them, unless hotspots="never".
  const missClick = async () => {
    const stage = (await tab.locator("folioscope-player .stage").boundingBox())!;
    await tab.mouse.click(stage.x + 5, stage.y + 5);
    return tab
      .locator("folioscope-player .viewport")
      .evaluate((el) => el.classList.contains("flash"));
  };
  await tab.goto(`${server.origin}/?folio=navigation`);
  await settledOn("Home");
  assert.equal(await missClick(), true);
  await tab.goto(`${server.origin}/?folio=navigation&hotspots=never`);
  await settledOn("Home");
  assert.equal(await missClick(), false);
  console.log("✓ hotspots: a click beside them flashes them, unless hotspots=never");

  // "While hovering" and "while pressing" hold a frame, and let go of it.
  await tab.goto(`${server.origin}/?folio=triggers`);
  await settledOn("Home"); // after the splash's 1.5 s delay
  // Home has two hotspots: the button is the one 48 px high (the swipe card is 200 px high).
  const hotspots = tab.locator('folioscope-player .frame[aria-label="Home"] .hotspot');
  const boxes = await Promise.all(
    Array.from({ length: await hotspots.count() }, (_, i) => hotspots.nth(i).boundingBox()),
  );
  const button = boxes.find((b) => b && Math.round(b.height) === 48)!;
  await tab.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
  await settledOn("Home, button hovered");
  await tab.mouse.down();
  await settledOn("Home, button pressed");
  await tab.mouse.up();
  await settledOn("Home, button hovered");
  await tab.mouse.move(button.x + button.width / 2, button.y - 40);
  await settledOn("Home");
  console.log("✓ hover and press: a frame while they last, then back");

  // A key trigger (Shift + right arrow) and a drag across the card open the details.
  await tab.locator('folioscope-player .frame[aria-label="Home"]').focus();
  await tab.keyboard.press("ArrowRight");
  await tab.waitForTimeout(400);
  await settledOn("Home");
  await tab.keyboard.press("Shift+ArrowRight");
  await settledOn("Details");
  await tab.locator('folioscope-player .frame button[aria-label="Back"]').click();
  await settledOn("Home");
  const swipe = boxes.find((b) => b && Math.round(b.height) === 200)!;
  await tab.mouse.move(swipe.x + swipe.width - 20, swipe.y + swipe.height / 2);
  await tab.mouse.down();
  await tab.mouse.move(swipe.x + 20, swipe.y + swipe.height / 2, { steps: 5 });
  await tab.mouse.up();
  await settledOn("Details");
  console.log("✓ keys and drags: a key combination and a swipe follow their links");

  // Overlays open over the screen, centered on a dimmed backdrop, and close by a button or outside.
  await tab.goto(`${server.origin}/?folio=overlay`);
  await settledOn("Home");
  const menu = tab.locator('folioscope-player .overlay[data-frame] .frame[aria-label="Menu"]');
  await tab.locator('folioscope-player .frame button[aria-label="Open menu"]').click();
  await menu.waitFor();
  await tab.waitForFunction(() =>
    document
      .querySelector("folioscope-player")!
      .shadowRoot!.getAnimations()
      .every((a) => a.playState === "finished"),
  );
  const box = (await menu.boundingBox())!;
  const stage = (await tab.locator("folioscope-player .stage").boundingBox())!;
  const centered = (a: number, b: number) => Math.abs(a - b) < 1;
  assert.ok(centered(box.x - stage.x, stage.x + stage.width - (box.x + box.width)));
  assert.ok(centered(box.y - stage.y, stage.y + stage.height - (box.y + box.height)));
  assert.equal(
    await tab
      .locator("folioscope-player .backdrop")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(0, 0, 0, 0.4)",
  );
  await tab.locator('folioscope-player .overlay button[aria-label="Close"]').click();
  await menu.waitFor({ state: "detached" });
  await tab.locator('folioscope-player .frame button[aria-label="Open menu"]').click();
  await menu.waitFor();
  await tab.mouse.click(stage.x + 5, stage.y + 5);
  await menu.waitFor({ state: "detached" });
  await settledOn("Home");
  console.log("✓ overlays: centered on a backdrop, closed by a button or a click outside");

  // Swapping an overlay with smart animate: the items both menus share move to their places.
  await tab.locator('folioscope-player .frame button[aria-label="Open menu"]').click();
  await menu.waitFor();
  await tab.locator('folioscope-player .overlay button[aria-label="More"]').click();
  await tab.locator("folioscope-player .smart").waitFor();
  await tab
    .locator('folioscope-player .overlay[data-frame] .frame[aria-label="Menu, more"]')
    .waitFor();
  await tab.locator("folioscope-player .smart").waitFor({ state: "detached" });
  await menu.waitFor({ state: "detached" });
  console.log("✓ overlays: a swap with smart animate moves the shared layers");

  // A scrolling frame: the content moves under fixed layers, and "scroll to" brings a card back.
  await tab.goto(`${server.origin}/?folio=scroll`);
  await settledOn("Feed");
  const scroller = tab.locator("folioscope-player .frame .scroll");
  const scrollTop = () => scroller.evaluate((el) => el.scrollTop);
  const view = (await scroller.boundingBox())!;
  await tab.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
  await tab.mouse.wheel(0, 600);
  await tab.waitForFunction(
    () =>
      document.querySelector("folioscope-player")!.shadowRoot!.querySelector(".scroll")!.scrollTop >
      0,
  );
  const layers = await tab
    .locator("folioscope-player .frame > img")
    .evaluateAll((imgs) => imgs.map((img) => img.getBoundingClientRect().top));
  assert.equal(layers.length, 2); // the background and the fixed layer stay in place
  await tab.locator('folioscope-player .content button[aria-label="Back to top"]').click();
  await tab.waitForFunction(
    () =>
      Math.abs(
        document.querySelector("folioscope-player")!.shadowRoot!.querySelector(".scroll")!
          .scrollTop - 112,
      ) < 1,
  );
  assert.ok(Math.abs((await scrollTop()) - 112) < 1);
  console.log("✓ scroll: the content scrolls under fixed layers, scroll to reaches its target");

  // A carousel scrolls sideways inside the screen; a section title sticks once scrolled to.
  await tab.goto(
    `${server.origin}/?folio=scroll&attributes=${encodeURIComponent('flow="Gallery flow"')}`,
  );
  await settledOn("Gallery");
  const carousel = tab.locator("folioscope-player .frame .scroll.inner");
  await carousel.evaluate((el) => el.scrollTo({ left: 800 }));
  await tab.locator('folioscope-player .scroll.inner button[aria-label="Slide 5"]').click();
  await settledOn("Feed");
  await tab.goto(
    `${server.origin}/?folio=scroll&attributes=${encodeURIComponent('flow="Gallery flow"')}`,
  );
  await settledOn("Gallery");
  const sticky = await tab.evaluate(async () => {
    const root = document.querySelector("folioscope-player")!.shadowRoot!;
    const main = root.querySelector<HTMLElement>(".frame > .scroll")!;
    main.scrollTo({ top: 600 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const img = [...root.querySelectorAll<HTMLImageElement>(".frame > .scroll img")].find(
      (i) => i.style.zIndex === "1",
    )!;
    return img.style.transform;
  });
  assert.equal(sticky, "translate(0px, 280px)", "the title holds at the top: 600 − 320");
  console.log("✓ scroll: a frame scrolls inside the screen, and a sticky title holds at the top");

  // Fullscreen on a wide screen: the prototype fits the height, centered, with the controls
  // visible.
  const wide = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await wide.goto(`${server.origin}/?folio=navigation&controls`);
  await wide.locator('folioscope-player .frame[aria-label="Home"]').waitFor();
  await wide.locator('folioscope-player .controls [aria-label="Fullscreen"]').click();
  await wide.waitForFunction(() => document.fullscreenElement !== null);
  await wide.waitForTimeout(300);
  const screen = (await wide.locator("folioscope-player .viewport").boundingBox())!;
  const shown = (await wide.locator("folioscope-player .stage").boundingBox())!;
  const bar = (await wide.locator("folioscope-player .controls").boundingBox())!;
  assert.ok(shown.height <= screen.height + 1 && shown.y >= screen.y - 1, "fits the height");
  assert.ok(Math.abs(shown.x - screen.x - (screen.x + screen.width - shown.x - shown.width)) < 2);
  assert.ok(bar.y + bar.height <= 901, "controls stay on screen");
  await wide.close();
  console.log("✓ fullscreen: the prototype fits the screen, centered, controls visible");

  // Interactive components change variant in place: while hovering, while pressing, on click.
  await tab.goto(`${server.origin}/?folio=components`);
  await settledOn("Home");
  const stateOf = (index: number) =>
    tab.locator("folioscope-player .component").nth(index).getAttribute("data-state");
  const zones = tab.locator("folioscope-player .component");
  const names = await zones.evaluateAll((els) => els.map((el) => el.getAttribute("data-state")));
  const pushButton = names.indexOf("State=Default");
  const toggleSwitch = names.indexOf("On=false");
  const pushBox = (await zones.nth(pushButton).boundingBox())!;
  await tab.mouse.move(pushBox.x + pushBox.width / 2, pushBox.y + pushBox.height / 2);
  await tab.waitForFunction(
    (i) =>
      document
        .querySelector("folioscope-player")!
        .shadowRoot!.querySelectorAll(".component")
        [i]!.getAttribute("data-state") === "State=Hover",
    pushButton,
  );
  await tab.mouse.down();
  assert.equal(await stateOf(pushButton), "State=Pressed");
  await tab.mouse.up();
  assert.equal(await stateOf(pushButton), "State=Hover");
  await tab.mouse.move(pushBox.x + pushBox.width / 2, pushBox.y - 60);
  assert.equal(await stateOf(pushButton), "State=Default");
  await zones.nth(toggleSwitch).locator("button").click();
  assert.equal(await stateOf(toggleSwitch), "On=true");
  // The knob slides: smart animate between the switch's states.
  await zones.nth(toggleSwitch).locator(".smart").waitFor();
  await zones.nth(toggleSwitch).locator(".smart").waitFor({ state: "detached" });
  await zones.nth(toggleSwitch).locator("button").click();
  assert.equal(await stateOf(toggleSwitch), "On=false");
  console.log("✓ components: variants change while hovering, while pressing and on click");

  // A component nested in another's state plays on its own; "after delay" works in a state.
  const cardZone = tab.locator('folioscope-player .component[data-state^="Open="]').first();
  await cardZone.locator(":scope > button").first().click();
  assert.equal(await cardZone.getAttribute("data-state"), "Open=true");
  const inner = cardZone.locator(".component");
  assert.equal(await inner.getAttribute("data-state"), "On=false");
  await inner.locator("button").click();
  assert.equal(await inner.getAttribute("data-state"), "On=true");
  assert.equal(await cardZone.getAttribute("data-state"), "Open=true", "the card stays open");
  await cardZone.locator(':scope > button[aria-label="Fold"]').click();
  assert.equal(await cardZone.getAttribute("data-state"), "Open=false");
  await tab.waitForFunction(() =>
    [
      ...document.querySelector("folioscope-player")!.shadowRoot!.querySelectorAll(".component"),
    ].some((c) => c.getAttribute("data-state") === "Shown=false"),
  );
  console.log("✓ nested components: a component in another's state, and after delay in a state");

  // Smart animate: the parts of both frames, paired by name, move and fade; then the new frame.
  await tab.goto(`${server.origin}/?folio=smart-animate`);
  await settledOn("Home");
  await tab.locator('folioscope-player .frame button[aria-label="Open"]').click();
  const smart = tab.locator("folioscope-player .smart");
  await smart.waitFor();
  // Every part of both frames, nested ones included; two paired plain boxes make one.
  assert.ok((await smart.locator(":scope > *").count()) >= 12);
  await tab.waitForTimeout(200);
  const transforms = await smart
    .locator(":scope > *")
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).transform));
  // Mid-way, parts are between their places: some are turning (a matrix with b ≠ 0).
  const turning = transforms.filter((t) => {
    const m = /matrix\(([^)]+)\)/.exec(t)?.[1]?.split(",").map(Number);
    return m && Math.abs(m[1]!) > 0.05 && Math.abs(m[1]!) < 0.95;
  });
  assert.ok(turning.length >= 1, "the arrow turns");
  await settledOn("Details");
  await smart.waitFor({ state: "detached" });
  await tab.locator('folioscope-player .frame button[aria-label="Back"]').click();
  await smart.waitFor();
  await settledOn("Home");
  await smart.waitFor({ state: "detached" });
  console.log("✓ smart animate: paired parts move from one frame to the other, both ways");

  // The same prototype from a .sketch file: a link with a slide, and back.
  await tab.goto(`${server.origin}/?folio=sketch-navigation`);
  await settledOn("Home");
  await tab.locator('folioscope-player .frame button[aria-label="Open details"]').click();
  await settledOn("Details");
  await tab.locator('folioscope-player .frame button[aria-label="Back"]').click();
  await settledOn("Home");
  console.log("✓ sketch: a .sketch prototype plays the same way");

  // And from a .penpot file, with its dissolve.
  await tab.goto(`${server.origin}/?folio=penpot-navigation`);
  await settledOn("Home");
  await tab.locator('folioscope-player .frame button[aria-label="Open details"]').click();
  await settledOn("Details");
  await tab.locator('folioscope-player .frame button[aria-label="Back"]').click();
  await settledOn("Home");
  console.log("✓ penpot: a .penpot prototype plays the same way");

  // And from an .xd file: a slide to the details, a dissolve back.
  await tab.goto(`${server.origin}/?folio=xd-navigation`);
  await settledOn("Home");
  await tab.locator('folioscope-player .frame button[aria-label="Open details"]').click();
  await settledOn("Details");
  await tab.locator('folioscope-player .frame button[aria-label="Back"]').click();
  await settledOn("Home");
  console.log("✓ xd: an .xd prototype plays the same way");

  // An artboard taller than its viewport scrolls; its last link is below the fold.
  await tab.goto(`${server.origin}/?folio=xd-scroll`);
  await settledOn("Feed");
  const xdScroller = tab.locator("folioscope-player .frame .scroll");
  const area = (await xdScroller.boundingBox())!;
  assert.ok(Math.abs(area.height - 812) < 1, "the frame is as tall as the viewport");
  await tab.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await tab.mouse.wheel(0, 2000);
  await tab.waitForFunction(
    () =>
      document.querySelector("folioscope-player")!.shadowRoot!.querySelector(".scroll")!.scrollTop >
      700,
  );
  await tab.locator('folioscope-player .content button[aria-label="Open details"]').click();
  await settledOn("Details");
  console.log("✓ xd: an artboard taller than its viewport scrolls");

  // The same with a .sketch prototype viewport, under a header fixed in place.
  await tab.goto(`${server.origin}/?folio=sketch-scroll`);
  await settledOn("Feed");
  const sketchScroller = tab.locator("folioscope-player .frame .scroll");
  const viewport = (await sketchScroller.boundingBox())!;
  assert.ok(Math.abs(viewport.height - 812) < 1, "the frame is as tall as the prototype viewport");
  const sketchLayers = await tab.evaluate(
    () =>
      document.querySelector("folioscope-player")!.shadowRoot!.querySelectorAll(".frame img")
        .length,
  );
  assert.equal(sketchLayers, 3, "background, scrolling content, fixed header");
  await tab.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
  await tab.mouse.wheel(0, 2000);
  await tab.locator('folioscope-player .content button[aria-label="Open details"]').click();
  await settledOn("Details");
  console.log(
    "✓ sketch: an artboard taller than its prototype viewport scrolls under fixed layers",
  );

  // An .xd overlay opens where XD puts it (a bottom sheet) and "previous artboard" closes it.
  await tab.goto(`${server.origin}/?folio=xd-overlay`);
  await settledOn("Home");
  const sheet = tab.locator('folioscope-player .overlay[data-frame] .frame[aria-label="Sheet"]');
  await tab.locator('folioscope-player .frame button[aria-label="Open sheet"]').click();
  await sheet.waitFor();
  await tab.waitForFunction(() =>
    document
      .querySelector("folioscope-player")!
      .shadowRoot!.getAnimations()
      .every((a) => a.playState === "finished"),
  );
  const sheetBox = (await sheet.boundingBox())!;
  const xdStage = (await tab.locator("folioscope-player .stage").boundingBox())!;
  const scale = xdStage.width / 375;
  assert.ok(Math.abs(sheetBox.x - xdStage.x) < 1, "the sheet starts at the screen's left edge");
  assert.ok(Math.abs(sheetBox.y - xdStage.y - 449 * scale) < 1.5, "the sheet is at y = 449");
  await tab.locator('folioscope-player .overlay button[aria-label="Close"]').click();
  await sheet.waitFor({ state: "detached" });
  console.log("✓ xd: an overlay opens at its position and closes with previous artboard");

  // A raw .fig next to its .folio plays the .folio; alone, the full player bakes it in a worker.
  const layerSrc = () =>
    tab.locator('folioscope-player .frame[aria-label="Home"] img').first().getAttribute("src");
  await tab.goto(`${server.origin}/?src=/navigation.fig`);
  await settledOn("Home");
  assert.match((await layerSrc()) ?? "", /^\/navigation\.folio\/layers\//);
  const stages: string[] = [];
  await tab.exposeFunction("onStage", (stage: string) => stages.push(stage));
  await tab.addInitScript(() =>
    document.addEventListener("folioscope:progress", (event) =>
      (window as unknown as { onStage(s: string): void }).onStage(
        (event as CustomEvent<{ stage: string }>).detail.stage,
      ),
    ),
  );
  await tab.goto(`${server.origin}/?src=/raw/navigation.fig`);
  await settledOn("Home");
  assert.match((await layerSrc()) ?? "", /^blob:/);
  await tab.locator('folioscope-player .frame button[aria-label="Open details"]').click();
  await settledOn("Details");
  assert.deepEqual(stages, ["download", "bake"]);
  // A second visit reads the bake from the cache.
  await tab.goto(`${server.origin}/?src=/raw/navigation.fig`);
  await settledOn("Home");
  assert.deepEqual(stages.slice(2), ["download", "cache"]);
  console.log("✓ full player: a raw .fig plays, baked in the browser, then from the cache");

  // A file the visitor drops: a blob: URL, whose format the bake reads from its contents.
  await tab.goto(`${server.origin}/?src=about:blank`);
  await tab.evaluate(async () => {
    const bytes = await (await fetch("/raw/navigation.fig")).blob();
    document.querySelector("folioscope-player")!.setAttribute("src", URL.createObjectURL(bytes));
  });
  await settledOn("Home");
  console.log("✓ full player: a dropped file (a blob: URL) plays");

  // A file with no screen is an error, not a blank player.
  await tab.route("**/empty.folio/index.json", (route) =>
    route.fulfill({
      json: { folio: 1, irVersion: 1, densities: [1], source: "fig", pages: [] },
    }),
  );
  await tab.goto(`${server.origin}/?src=about:blank`);
  const message = await tab.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const player = document.querySelector("folioscope-player")!;
        player.addEventListener("folioscope:error", (event) =>
          resolve(String((event as CustomEvent<{ error: unknown }>).detail.error)),
        );
        player.setAttribute("src", "/empty.folio");
      }),
  );
  assert.match(message, /no screen to play/);
  console.log("✓ errors: a file with no screen says so");

  // Fonts for a raw .sketch, which stores no glyphs: given as children, by a shared set, or by
  // registerFont(). Which fonts the bake lacks is told by folioscope:font-missing.
  await tab.addInitScript(() => {
    const seen = ((window as unknown as { seen: object }).seen = {
      loads: 0,
      missing: [] as string[],
    });
    document.addEventListener("folioscope:load", () => seen.loads++);
    document.addEventListener("folioscope:font-missing", (event) =>
      seen.missing.push((event as CustomEvent<{ font: string }>).detail.font),
    );
  });
  const inter = '<folioscope-font src="/fonts/Inter-Latin.ttf"';
  const open = (query: Record<string, string>) =>
    tab.goto(`${server.origin}/?src=/raw/text.sketch&${new URLSearchParams(query)}`);
  const seen = () =>
    tab.evaluate(() => (window as unknown as { seen: { loads: number; missing: string[] } }).seen);
  const loaded = (loads: number) =>
    tab.waitForFunction(
      (n) => (window as unknown as { seen: { loads: number } }).seen.loads >= n,
      loads,
    );

  await open({});
  await loaded(1);
  assert.deepEqual((await seen()).missing.toSorted(), ["Brand-Bold", "Inter-Regular"]);

  await open({ children: `${inter}></folioscope-font>` });
  await loaded(1);
  assert.deepEqual((await seen()).missing, ["Brand-Bold"]);

  // A family name it also answers to, then a pattern.
  await open({ children: `${inter} family="Brand"></folioscope-font>` });
  await loaded(1);
  assert.deepEqual((await seen()).missing, []);
  await open({ children: `${inter} match="Br?nd*"></folioscope-font>` });
  await loaded(1);
  assert.deepEqual((await seen()).missing, []);

  // A set shared by several players, named by the fonts attribute.
  await open({
    before: `<folioscope-fonts id="brand">${inter} family="Brand"></folioscope-fonts>`,
    attributes: 'fonts="brand"',
  });
  await loaded(1);
  assert.deepEqual((await seen()).missing, []);

  // registerFont() after the first bake: the file is baked again with the font.
  await open({});
  await loaded(1);
  await tab.evaluate(() =>
    (
      document.querySelector("folioscope-player") as HTMLElement & {
        registerFont(font: object): void;
      }
    ).registerFont({ src: "/fonts/Inter-Latin.ttf", match: "Br?nd*" }),
  );
  await loaded(2);
  assert.equal((await seen()).missing.length, 2, "nothing more is missing after the second bake");
  console.log("✓ fonts: <folioscope-font>, a family or a pattern, a shared set and registerFont()");

  // A folder with its manifest, a regular expression, a stylesheet; fonts the design does not use
  // are not fetched.
  await open({ children: '<folioscope-font base="/fonts/" match="/^Brand$/"></folioscope-font>' });
  await loaded(1);
  assert.deepEqual((await seen()).missing, []);
  await open({ children: '<folioscope-font css="/fonts/fonts.css"></folioscope-font>' });
  await loaded(1);
  assert.deepEqual((await seen()).missing, []);
  await open({
    children: `${inter}></folioscope-font><folioscope-font family="Unused" src="/fonts/nowhere.ttf"></folioscope-font>`,
  });
  await loaded(1);
  assert.deepEqual((await seen()).missing, ["Brand-Bold"], "the unused font is not fetched");
  console.log(
    "✓ fonts: a folder's manifest, a stylesheet, a regular expression, only what is used",
  );

  // Without a poster, the frame's baked placeholder shows while its layers load.
  const slow = await browser.newPage();
  await slow.route("**/layers/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await slow.goto(`${server.origin}/?folio=navigation`);
  const placeholder = slow.locator("folioscope-player .poster");
  await placeholder.waitFor();
  assert.match((await placeholder.getAttribute("src")) ?? "", /^data:image\/png;base64,/);
  await slow.locator('folioscope-player .frame[aria-label="Home"]').waitFor();
  await placeholder.waitFor({ state: "detached" });
  console.log("✓ placeholder: a blurred preview until the first frame is decoded");

  // Accessibility: axe finds nothing serious in the player, on several prototypes, with its
  // controls; with prefers-reduced-motion, a transition is a cut.
  const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  for (const folio of ["navigation", "overlay", "components", "scroll"]) {
    await tab.goto(`${server.origin}/?folio=${folio}&controls`);
    await tab.locator("folioscope-player .stage > .frame").first().waitFor();
    await tab.addScriptTag({ content: axe });
    const violations = await tab.evaluate(async () => {
      const result = await (
        window as unknown as {
          axe: {
            run(
              context: object,
              options: object,
            ): Promise<{ violations: { id: string; impact: string }[] }>;
          };
        }
      ).axe.run({ include: [["folioscope-player"]] }, { resultTypes: ["violations"] });
      return result.violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => v.id);
    });
    assert.deepEqual(violations, [], `${folio}: ${violations.join(", ")}`);
  }
  const reduced = await browser.newPage({
    reducedMotion: "reduce",
    viewport: { width: 375, height: 812 },
  });
  await reduced.goto(`${server.origin}/?folio=navigation`);
  await reduced.locator('folioscope-player .frame button[aria-label="Open details"]').click();
  const animations = await reduced.evaluate(
    () => document.querySelector("folioscope-player")!.shadowRoot!.getAnimations().length,
  );
  assert.equal(animations, 0, "no animation when motion is reduced");
  await reduced.close();
  console.log("✓ accessibility: axe finds nothing serious; reduced motion plays no transition");

  assert.deepEqual(errors, []);
} finally {
  await profile.close();
  await browser.close();
  server.close();
}
