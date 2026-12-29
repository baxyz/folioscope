// SPDX-License-Identifier: AGPL-3.0-or-later
// Writes every file of fixtures/: the design files the tests and the site's demos are baked from.
// Each function below builds one of them with the builder of its format (figma.ts, sketch.ts,
// penpot.ts, xd.ts); the table at the end of the file names the file each one writes. The output
// is deterministic (fixed ids and dates), so running this again without a change rewrites the same
// bytes. Run with `pnpm --filter @folioscope/fixtures-tools generate`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { effect, FigmaBuilder, gradient } from "./figma.ts";
import { checkerPng } from "./png.ts";
import { PenpotBuilder } from "./penpot.ts";
import { SketchBuilder } from "./sketch.ts";
import { XdBuilder } from "./xd.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures");

const PHONE = { width: 375, height: 812 };
const BLUE = "#2563EB";
const GREY = "#E5E7EB";
const INK = "#111827";

type Box = { x: number; y: number; width: number; height: number };

/** A label centered in `box` (a button), in Inter Semi Bold. */
function label(
  figma: FigmaBuilder,
  parent: ReturnType<FigmaBuilder["page"]>,
  name: string,
  box: Box,
  text: string,
  color = "#FFFFFF",
  size = 16,
) {
  const height = Math.round(size * 1.21);
  const at = { x: box.x, y: box.y + (box.height - height) / 2, width: box.width, height };
  return figma.text(parent, name, at, text, color, size, { style: "Semi Bold", align: "CENTER" });
}

/** Where a line of `text` starts to look centered in `box`, for formats without alignment here. */
function centered(box: Box, text: string, size: number) {
  const width = Array.from(new Intl.Segmenter().segment(text)).length * size * 0.56;
  return { x: box.x + (box.width - width) / 2, width };
}

/** A label centered in `box`, in a `.sketch` artboard (coordinates of the artboard). */
function sketchLabel(
  sketch: SketchBuilder,
  artboard: Parameters<SketchBuilder["text"]>[0],
  box: Box,
  text: string,
  color = "#FFFFFF",
  size = 16,
) {
  const height = Math.round(size * 1.25);
  const at = { ...centered(box, text, size), y: box.y + (box.height - height) / 2, height };
  return sketch.text(artboard, `${text} label`, at, text, { name: "Inter-SemiBold", size }, color);
}

/** A label centered in `box`, on a Penpot board (coordinates of the page). */
function penpotLabel(
  penpot: PenpotBuilder,
  page: Parameters<PenpotBuilder["text"]>[0],
  board: Parameters<PenpotBuilder["text"]>[1],
  box: Box,
  text: string,
  color = "#FFFFFF",
  size = 16,
) {
  const height = Math.round(size * 1.2);
  const at = { ...centered(box, text, size), y: box.y + (box.height - height) / 2, height };
  return penpot.text(page, board, `${text} label`, at, [
    { text, family: "Inter", weight: 600, size, color },
  ]);
}

/** A label centered in `box`, in an `.xd` artboard (its `y` is the baseline). */
function xdLabel(
  xd: XdBuilder,
  artboard: Parameters<XdBuilder["text"]>[0],
  box: Box,
  text: string,
  color = "#FFFFFF",
  size = 16,
) {
  const at = { x: centered(box, text, size).x, y: box.y + box.height / 2 + size * 0.36 };
  return xd.text(
    artboard,
    `${text} label`,
    at,
    text,
    { family: "Inter", style: "Semi Bold", size },
    color,
  );
}

/** A text at (x, y) that grows with its content: a title in Bold, else Regular. */
function words(
  figma: FigmaBuilder,
  parent: ReturnType<FigmaBuilder["page"]>,
  name: string,
  at: { x: number; y: number },
  text: string,
  options: { size?: number; color?: string; bold?: boolean } = {},
) {
  const size = options.size ?? 16;
  const box = { ...at, width: text.length * size * 0.55, height: Math.round(size * 1.21) };
  return figma.text(parent, name, box, text, options.color ?? INK, size, {
    style: options.bold ? "Bold" : "Regular",
  });
}

/** Two screens, a button to go forward, a button to go back. One flow. */
function navigation(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");

  const home = figma.frame(page, "Home", { x: 0, y: 0, ...PHONE });
  const details = figma.frame(page, "Details", { x: 475, y: 0, ...PHONE }, "#F9FAFB");
  figma.flowStart(home, "Main flow", "Open the details screen and come back");

  figma.rect(home, "Header", { x: 0, y: 0, width: 375, height: 96 }, GREY);
  words(figma, home, "Title", { x: 24, y: 52 }, "Home", { size: 24, bold: true });
  words(figma, home, "Intro", { x: 24, y: 128 }, "Tap the blue button to open the details.");
  const openBox = { x: 88, y: 640, width: 200, height: 48 };
  const open = figma.rect(home, "Open details", openBox, BLUE, 24);
  label(figma, home, "Open details label", openBox, "Open details →");
  figma.on(open, "ON_CLICK", {
    kind: "navigate",
    to: details,
    transition: { type: "DISSOLVE", durationMs: 300, easing: "OUT_CUBIC" },
  });

  const backBox = { x: 16, y: 56, width: 80, height: 32 };
  const back = figma.rect(details, "Back", backBox, GREY, 8);
  label(figma, details, "Back label", backBox, "← Back", INK, 14);
  figma.on(back, "ON_CLICK", { kind: "back" });
  words(figma, details, "Title", { x: 24, y: 120 }, "Details", { size: 24, bold: true });
  words(figma, details, "Body", { x: 24, y: 168 }, "Back returns to the previous screen.");

  return figma;
}

/**
 * Smart animate: the card of Home grows into the header of Details, the title fades out and a body
 * fades in; the back button returns the same way.
 */
function smartAnimate(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");
  const home = figma.frame(page, "Home", { x: 0, y: 0, ...PHONE });
  const details = figma.frame(page, "Details", { x: 475, y: 0, ...PHONE });
  figma.flowStart(home, "Smart animate flow");

  words(figma, home, "Title", { x: 24, y: 64 }, "Trips", { size: 28, bold: true });
  figma.rect(home, "Card", { x: 24, y: 128, width: 160, height: 120 }, BLUE, 16);
  words(figma, home, "Place", { x: 40, y: 208 }, "Lisbon", {
    size: 20,
    bold: true,
    color: "#FFFFFF",
  });
  const openBox = { x: 88, y: 640, width: 200, height: 48 };
  const open = figma.rect(home, "Open", openBox, "#1E3A8A", 24);
  label(figma, home, "Open label", openBox, "Open the trip →");
  figma.on(open, "ON_CLICK", {
    kind: "navigate",
    to: details,
    transition: { type: "SMART_ANIMATE", durationMs: 400, easing: "INOUT_CUBIC" },
  });

  // A frame whose children move on their own, and an arrow that turns a quarter.
  const panel = figma.frame(home, "Panel", { x: 24, y: 300, width: 200, height: 120 }, GREY);
  figma.rect(panel, "Label", { x: 16, y: 16, width: 120, height: 24 }, "#FFFFFF", 4);
  figma.ellipse(panel, "Dot", { x: 150, y: 60, width: 24, height: 24 }, "#16A34A");
  figma.rect(home, "Arrow", { x: 280, y: 140, width: 48, height: 8 }, "#111827", 4);
  const panel2 = figma.frame(details, "Panel", { x: 24, y: 620, width: 327, height: 80 }, GREY);
  figma.rect(panel2, "Label", { x: 180, y: 28, width: 120, height: 24 }, "#FFFFFF", 4);
  figma.ellipse(panel2, "Dot", { x: 16, y: 28, width: 24, height: 24 }, "#16A34A");
  const arrow = figma.rect(
    details,
    "Arrow",
    { x: 340, y: 360, width: 48, height: 8 },
    "#111827",
    4,
  );
  figma.set(arrow, { transform: { m00: 0, m01: -1, m02: 340, m10: 1, m11: 0, m12: 360 } });

  figma.rect(details, "Card", { x: 0, y: 0, width: 375, height: 320 }, BLUE, 0);
  words(figma, details, "Place", { x: 24, y: 256 }, "Lisbon", {
    size: 32,
    bold: true,
    color: "#FFFFFF",
  });
  figma.rect(details, "Body", { x: 24, y: 352, width: 327, height: 240 }, GREY, 12);
  words(figma, details, "Dates", { x: 40, y: 376 }, "3 nights • 2 guests");
  words(figma, details, "Rating", { x: 40, y: 408 }, "★★★★ by the river", { color: "#4B5563" });
  const backBox = { x: 16, y: 56, width: 80, height: 32 };
  const back = figma.rect(details, "Back", backBox, "#FFFFFF", 16);
  label(figma, details, "Back label", backBox, "← Back", INK, 14);
  figma.on(back, "ON_CLICK", { kind: "back" });

  return figma;
}

/** A menu opened as a centered overlay over a dimmed backdrop, closed by a button or outside. */
function overlay(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");

  const home = figma.frame(page, "Home", { x: 0, y: 0, ...PHONE });
  const menu = figma.frame(page, "Menu", { x: 475, y: 0, width: 280, height: 320 }, "#FFFFFF");
  figma.flowStart(home, "Overlay flow");
  figma.overlay(menu, { position: "CENTER", closeOnClickOutside: true, backdrop: "#00000066" });

  words(figma, home, "Title", { x: 24, y: 64 }, "Overlay", { size: 28, bold: true });
  words(figma, home, "Intro", { x: 24, y: 112 }, "The menu opens over this screen.");
  const openBox = { x: 88, y: 640, width: 200, height: 48 };
  const open = figma.rect(home, "Open menu", openBox, BLUE, 24);
  label(figma, home, "Open menu label", openBox, "Open the menu ↑");
  figma.on(open, "ON_CLICK", {
    kind: "overlay",
    to: menu,
    transition: { type: "MOVE_FROM_BOTTOM", durationMs: 250, easing: "OUT_CUBIC" },
  });
  const items = ["Profile", "Settings", "Help", "Language", "About"];
  for (let i = 0; i < 3; i++) {
    figma.rect(menu, `Item ${i + 1}`, { x: 24, y: 24 + i * 64, width: 232, height: 48 }, GREY, 8);
    words(figma, menu, `Item ${i + 1} label`, { x: 40, y: 38 + i * 64 }, items[i]!);
  }
  const closeBox = { x: 24, y: 248, width: 232, height: 48 };
  const close = figma.rect(menu, "Close", closeBox, BLUE, 24);
  label(figma, menu, "Close label", closeBox, "Close ×");
  figma.on(close, "ON_CLICK", { kind: "close" });

  // "More" swaps the menu for a taller one, with smart animate: the shared items move.
  const more = figma.frame(
    page,
    "Menu, more",
    { x: 800, y: 0, width: 280, height: 448 },
    "#FFFFFF",
  );
  figma.overlay(more, { position: "CENTER", closeOnClickOutside: true, backdrop: "#00000066" });
  for (let i = 0; i < 5; i++) {
    figma.rect(more, `Item ${i + 1}`, { x: 24, y: 24 + i * 64, width: 232, height: 48 }, GREY, 8);
    words(figma, more, `Item ${i + 1} label`, { x: 40, y: 38 + i * 64 }, items[i]!);
  }
  const lessBox = { x: 24, y: 376, width: 232, height: 48 };
  const less = figma.rect(more, "Close", lessBox, BLUE, 24);
  label(figma, more, "Close label", lessBox, "Close ×");
  figma.on(less, "ON_CLICK", { kind: "close" });
  const moreBox = { x: 184, y: 200, width: 72, height: 32 };
  const expand = figma.rect(menu, "More", moreBox, "#DBEAFE", 8);
  label(figma, menu, "More label", moreBox, "More ↓", BLUE, 14);
  figma.on(expand, "ON_CLICK", {
    kind: "swap",
    to: more,
    transition: { type: "SMART_ANIMATE", durationMs: 300 },
  });

  return figma;
}

/**
 * A vertically scrolling feed with a fixed header and tab bar, and a "back to top" link. Figma
 * plays the scroll only with a device set on the page and the content grouped in a frame, as
 * importing variants of this file into Figma showed.
 */
function scroll(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");
  figma.device(page, "APPLE_IPHONE_11PRO_SPACEGREY", 375, 812);

  const feed = figma.frame(page, "Feed", { x: 0, y: 0, ...PHONE }, "#F9FAFB");
  figma.flowStart(feed, "Scroll flow");
  figma.scrollable(feed);

  // Room below the last item for the fixed tab bar (84) and a margin.
  const height = 10 * 216 + 48 + 16 + 84 + 16;
  const content = figma.frame(feed, "Content", { x: 0, y: 112, width: 375, height }, "#F9FAFB");
  const cards = Array.from({ length: 10 }, (_, i) => {
    const card = figma.rect(
      content,
      `Card ${i + 1}`,
      { x: 16, y: i * 216, width: 343, height: 200 },
      i % 2 ? GREY : "#DBEAFE",
      16,
    );
    words(figma, content, `Card ${i + 1} title`, { x: 32, y: i * 216 + 16 }, `Post ${i + 1}`, {
      size: 20,
      bold: true,
    });
    words(
      figma,
      content,
      `Card ${i + 1} text`,
      { x: 32, y: i * 216 + 48 },
      "Scroll on: the header and tabs stay.",
      {
        color: "#4B5563",
      },
    );
    return card;
  });
  const topBox = { x: 88, y: 10 * 216, width: 200, height: 48 };
  const top = figma.rect(content, "Back to top", topBox, BLUE, 24);
  label(figma, content, "Back to top label", topBox, "Back to top ↑");
  figma.on(top, "ON_CLICK", {
    kind: "scrollTo",
    to: cards[0]!,
    transition: { type: "SCROLL_ANIMATE", durationMs: 400, easing: "INOUT_CUBIC" },
  });
  figma.fixed(figma.rect(feed, "Header", { x: 0, y: 0, width: 375, height: 96 }, "#FFFFFF"));
  figma.fixed(
    words(figma, feed, "Header title", { x: 24, y: 52 }, "Feed", { size: 24, bold: true }),
  );
  figma.fixed(figma.rect(feed, "Tab bar", { x: 0, y: 728, width: 375, height: 84 }, "#FFFFFF"));
  for (const [i, tab] of ["Home", "Search", "Profile"].entries()) {
    const box = { x: i * 125, y: 744, width: 125, height: 24 };
    figma.fixed(label(figma, feed, `Tab ${tab}`, box, tab, i === 0 ? BLUE : "#6B7280", 14));
  }

  // A second screen: a carousel that scrolls sideways inside it, and a section title that
  // sticks at the top once the screen scrolls to it.
  const gallery = figma.frame(page, "Gallery", { x: 475, y: 0, ...PHONE }, "#FFFFFF");
  figma.flowStart(gallery, "Gallery flow");
  figma.scrollable(gallery);
  words(figma, gallery, "Title", { x: 24, y: 48 }, "Gallery  ← swipe →", { size: 24, bold: true });
  const carousel = figma.frame(
    gallery,
    "Carousel",
    { x: 16, y: 96, width: 343, height: 200 },
    GREY,
  );
  figma.scrollable(carousel, "HORIZONTAL");
  for (let i = 0; i < 5; i++) {
    const slideBox = { x: i * 216, y: 0, width: 200, height: 200 };
    const slide = figma.rect(carousel, `Slide ${i + 1}`, slideBox, i % 2 ? "#DBEAFE" : BLUE, 16);
    const text = i === 4 ? "Open the feed →" : `${i + 1} / 5`;
    label(figma, carousel, `Slide ${i + 1} label`, slideBox, text, i % 2 ? BLUE : "#FFFFFF", 20);
    if (i === 4) figma.on(slide, "ON_CLICK", { kind: "navigate", to: feed });
  }
  // A frame, so that its title sticks with it.
  const section = figma.frame(gallery, "Section", { x: 0, y: 320, width: 375, height: 48 }, INK);
  words(figma, section, "Section title", { x: 24, y: 14 }, "Recent • sticks at the top", {
    color: "#FFFFFF",
  });
  figma.set(section, { scrollBehavior: "STICKY_SCROLLS" });
  for (let i = 0; i < 8; i++) {
    figma.rect(
      gallery,
      `Row ${i + 1}`,
      { x: 16, y: 384 + i * 160, width: 343, height: 144 },
      GREY,
      12,
    );
    words(figma, gallery, `Row ${i + 1} title`, { x: 32, y: 400 + i * 160 }, `Photo ${i + 1}`, {
      bold: true,
    });
  }

  return figma;
}

/** A splash screen that moves on by itself, then a button with hover and press feedback. */
function triggers(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");

  const splash = figma.frame(page, "Splash", { x: 0, y: 0, ...PHONE }, BLUE);
  label(
    figma,
    splash,
    "Logo",
    { x: 0, y: 360, width: 375, height: 48 },
    "Folioscope",
    "#FFFFFF",
    36,
  );
  label(
    figma,
    splash,
    "Wait",
    { x: 0, y: 420, width: 375, height: 24 },
    "Moving on in 1.5 s…",
    "#DBEAFE",
    16,
  );
  const home = figma.frame(page, "Home", { x: 475, y: 0, ...PHONE });
  const hovered = figma.frame(page, "Home, button hovered", { x: 950, y: 0, ...PHONE });
  const pressed = figma.frame(page, "Home, button pressed", { x: 1425, y: 0, ...PHONE });
  figma.flowStart(splash, "Triggers flow");

  figma.on(
    splash,
    "AFTER_TIMEOUT",
    { kind: "navigate", to: home, transition: { type: "DISSOLVE", durationMs: 500 } },
    1500,
  );
  const button = { x: 88, y: 640, width: 200, height: 48 };
  const plain = figma.rect(home, "Button", button, BLUE, 24);
  label(figma, home, "Button label", button, "Hover me, press me");
  words(figma, home, "Title", { x: 24, y: 64 }, "Triggers", { size: 28, bold: true });
  figma.on(plain, "ON_HOVER", { kind: "navigate", to: hovered });
  figma.on(plain, "ON_PRESS", { kind: "navigate", to: pressed });
  // While hovering, the hovered screen is shown: pressing must be wired on its button too.
  const hoveredButton = figma.rect(hovered, "Button", button, "#1D4ED8", 24);
  label(figma, hovered, "Button label", button, "Hovered… now press");
  words(figma, hovered, "Title", { x: 24, y: 64 }, "Triggers", { size: 28, bold: true });
  figma.on(hoveredButton, "ON_PRESS", { kind: "navigate", to: pressed });
  figma.rect(pressed, "Button", button, "#1E3A8A", 24);
  label(figma, pressed, "Button label", button, "Pressed ✓");
  words(figma, pressed, "Title", { x: 24, y: 64 }, "Triggers", { size: 28, bold: true });

  // Shift + right arrow, or a swipe on the card, opens the details, which has a Back button.
  const details = figma.frame(page, "Details", { x: 1900, y: 0, ...PHONE }, "#F9FAFB");
  figma.on(
    home,
    "ON_KEY_DOWN",
    { kind: "navigate", to: details, transition: { type: "SLIDE_FROM_RIGHT", durationMs: 300 } },
    0,
    [16, 39],
  );
  const cardBox = { x: 24, y: 160, width: 327, height: 200 };
  const card = figma.rect(home, "Swipe card", cardBox, GREY, 16);
  label(figma, home, "Swipe card label", { ...cardBox, y: 220, height: 40 }, "Swipe me ←", INK, 20);
  label(
    figma,
    home,
    "Keys hint",
    { ...cardBox, y: 270, height: 24 },
    "or press ⇧ + →",
    "#4B5563",
    16,
  );
  figma.on(card, "DRAG", {
    kind: "navigate",
    to: details,
    transition: { type: "SLIDE_FROM_RIGHT", durationMs: 300 },
  });
  const backBox = { x: 16, y: 56, width: 80, height: 32 };
  const back = figma.rect(details, "Back", backBox, GREY, 8);
  label(figma, details, "Back label", backBox, "← Back", INK, 14);
  figma.on(back, "ON_CLICK", { kind: "back" });
  words(figma, details, "Title", { x: 24, y: 120 }, "Details", { size: 24, bold: true });

  return figma;
}

/**
 * Interactive components: a button whose variants follow the pointer (while hovering, while
 * pressing), and a switch toggled by clicks. The components live on a page of their own.
 */
function components(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");
  const library = figma.page("Components");

  const size = { width: 200, height: 48 };
  const buttons = figma.componentSet(
    library,
    "Button",
    { x: 0, y: 0, width: 248, height: 192 },
    "State",
    ["Default", "Hover", "Pressed"],
  );
  const idle = figma.variant(buttons, "State=Default", { x: 24, y: 24, ...size }, BLUE, 24);
  const hover = figma.variant(buttons, "State=Hover", { x: 24, y: 72, ...size }, "#1D4ED8", 24);
  const pressed = figma.variant(
    buttons,
    "State=Pressed",
    { x: 24, y: 120, ...size },
    "#1E3A8A",
    24,
  );
  for (const [variant, text] of [
    [idle, "Hover me"],
    [hover, "Now press me"],
    [pressed, "Pressed ✓"],
  ] as const) {
    label(figma, variant, "Label", { x: 0, y: 0, ...size }, text);
  }
  figma.on(idle, "ON_HOVER", { kind: "changeTo", to: hover });
  figma.on(hover, "ON_PRESS", { kind: "changeTo", to: pressed });

  const track = { width: 64, height: 36 };
  const knob = (x: number) => ({ x, y: 4, width: 28, height: 28 });
  const switches = figma.componentSet(
    library,
    "Switch",
    { x: 300, y: 0, width: 112, height: 132 },
    "On",
    ["false", "true"],
  );
  const off = figma.variant(switches, "On=false", { x: 24, y: 24, ...track }, GREY, 18);
  figma.rect(off, "Knob", knob(4), "#FFFFFF", 14);
  const on = figma.variant(switches, "On=true", { x: 24, y: 72, ...track }, "#16A34A", 18);
  figma.rect(on, "Knob", knob(32), "#FFFFFF", 14);
  const toggle = { type: "DISSOLVE", durationMs: 200 } as const;
  // The switch's knob slides from one state to the other: smart animate between states.
  const slide = { type: "SMART_ANIMATE", durationMs: 200 } as const;
  figma.on(off, "ON_CLICK", { kind: "changeTo", to: on, transition: slide });
  figma.on(on, "ON_CLICK", { kind: "changeTo", to: off, transition: slide });

  // A card that expands on click, with a switch inside its expanded state: an interactive
  // component nested in another's state.
  const card = { width: 327, height: 120 };
  const cards = figma.componentSet(
    library,
    "Card",
    { x: 0, y: 240, width: 375, height: 312 },
    "Open",
    ["false", "true"],
  );
  const closed = figma.variant(cards, "Open=false", { x: 24, y: 24, ...card }, GREY, 16);
  const opened = figma.variant(cards, "Open=true", { x: 24, y: 168, ...card }, "#DBEAFE", 16);
  words(figma, closed, "Title", { x: 16, y: 16 }, "A card", { size: 20, bold: true });
  words(figma, closed, "Hint", { x: 16, y: 52 }, "Tap it to open ↓", { color: "#4B5563" });
  words(figma, opened, "Hint", { x: 16, y: 76 }, "Wi-Fi", { bold: true });
  figma.on(closed, "ON_CLICK", { kind: "changeTo", to: opened, transition: toggle });
  const foldBox = { x: 16, y: 16, width: 120, height: 32 };
  const fold = figma.rect(opened, "Fold", foldBox, BLUE, 8);
  label(figma, opened, "Fold label", foldBox, "Fold ↑", "#FFFFFF", 14);
  figma.on(fold, "ON_CLICK", { kind: "changeTo", to: closed, transition: toggle });
  figma.instance(opened, off, "Inner switch", { x: 247, y: 68, ...track });

  // A toast that hides itself after a delay: "after delay" inside a state.
  const toasts = figma.componentSet(
    library,
    "Toast",
    { x: 400, y: 240, width: 280, height: 168 },
    "Shown",
    ["true", "false"],
  );
  const shown = figma.variant(
    toasts,
    "Shown=true",
    { x: 24, y: 24, width: 232, height: 48 },
    "#111827",
    12,
  );
  const hidden = figma.variant(
    toasts,
    "Shown=false",
    { x: 24, y: 96, width: 232, height: 48 },
    "#FFFFFF",
    12,
  );
  label(figma, shown, "Message", { x: 0, y: 0, width: 232, height: 48 }, "Saved ✓ (hides in 1 s)");
  figma.on(shown, "AFTER_TIMEOUT", { kind: "changeTo", to: hidden, transition: toggle }, 1000);

  // A chip whose label the instance changes: in its other state, laid out again around the
  // longer label (auto layout that hugs its content). Selected, it shows a check before the
  // label, so it grows: smart animate stretches it and slides the label. The label is 16 px
  // Inter, 19 px tall.
  const chips = figma.componentSet(
    library,
    "Chip",
    { x: 700, y: 0, width: 160, height: 132 },
    "Selected",
    ["false", "true"],
  );
  const chip = (y: number, selected: boolean) => {
    const check = selected ? 8 + 6 : 0;
    const variant = figma.variant(
      chips,
      `Selected=${selected}`,
      { x: 24, y, width: 16 + check + 38 + 16, height: 35 },
      selected ? BLUE : GREY,
      18,
    );
    figma.row(variant, [16, 8], 6);
    if (selected)
      figma.ellipse(variant, "Check", { x: 16, y: 13.5, width: 8, height: 8 }, "#FFFFFF");
    const box = { x: 16 + check, y: 8, width: 38, height: 19 };
    const color = selected ? "#FFFFFF" : "#111827";
    return [variant, figma.text(variant, "Label", box, "Chip", color)];
  };
  const [unselected, chipLabel] = chip(24, false);
  const [selected] = chip(72, true);
  const morph = { type: "SMART_ANIMATE", durationMs: 250, easing: "INOUT_CUBIC" } as const;
  figma.on(unselected!, "ON_CLICK", { kind: "changeTo", to: selected!, transition: morph });
  figma.on(selected!, "ON_CLICK", { kind: "changeTo", to: unselected!, transition: morph });

  const home = figma.frame(page, "Home", { x: 0, y: 0, ...PHONE });
  figma.flowStart(home, "Components flow");
  // Figma would store the instance's size and glyphs after laying out the override: the
  // generator cannot, so the size is the label's width in Inter (160 px) plus the padding.
  const filter = figma.instance(home, unselected!, "Filter", {
    x: 24,
    y: 300,
    width: 192,
    height: 35,
  });
  figma.overrideText(filter, chipLabel!, "Only the open tickets");
  words(figma, home, "Title", { x: 24, y: 56 }, "Components", { size: 28, bold: true });
  words(figma, home, "Filter hint", { x: 24, y: 272 }, "Filter: tap the chip");
  words(figma, home, "Switch label", { x: 24, y: 408 }, "Notifications", { bold: true });
  figma.instance(home, idle, "Button", { x: 88, y: 640, ...size });
  figma.instance(home, off, "Switch", { x: 287, y: 400, ...track });
  figma.instance(home, closed, "Card", { x: 24, y: 120, ...card });
  figma.instance(home, shown, "Toast", { x: 72, y: 720, width: 232, height: 48 });

  return figma;
}

/** Two pages; the first has two flows of two screens each, the second one flow. */
function flowsAndPages(): FigmaBuilder {
  const figma = new FigmaBuilder();

  const onboarding = figma.page("Onboarding");
  for (const [i, name] of ["Sign up", "Log in"].entries()) {
    const y = i * 912;
    const first = figma.frame(onboarding, `${name} 1`, { x: 0, y, ...PHONE });
    const second = figma.frame(onboarding, `${name} 2`, { x: 475, y, ...PHONE }, "#F9FAFB");
    figma.flowStart(first, name);
    const nextBox = { x: 88, y: 640, width: 200, height: 48 };
    const next = figma.rect(first, "Next", nextBox, BLUE, 24);
    label(figma, first, "Next label", nextBox, "Next →");
    figma.on(next, "ON_CLICK", {
      kind: "navigate",
      to: second,
      transition: { type: "PUSH_FROM_RIGHT", durationMs: 300, easing: "INOUT_CUBIC" },
    });
    const backBox = { x: 16, y: 56, width: 80, height: 32 };
    const back = figma.rect(second, "Back", backBox, GREY, 8);
    label(figma, second, "Back label", backBox, "← Back", INK, 14);
    figma.on(back, "ON_CLICK", { kind: "back" });
    words(figma, first, "Title", { x: 24, y: 64 }, `${name}, step 1`, { size: 24, bold: true });
    words(figma, second, "Title", { x: 24, y: 120 }, `${name}, step 2`, { size: 24, bold: true });
  }

  const app = figma.page("App");
  const dashboard = figma.frame(app, "Dashboard", { x: 0, y: 0, ...PHONE });
  const settings = figma.frame(app, "Settings", { x: 475, y: 0, ...PHONE }, "#F9FAFB");
  figma.flowStart(dashboard, "App");
  words(figma, dashboard, "Title", { x: 24, y: 64 }, "Dashboard", { size: 24, bold: true });
  const gearBox = { x: 311, y: 56, width: 48, height: 48 };
  const gear = figma.rect(dashboard, "Settings button", gearBox, GREY, 24);
  label(figma, dashboard, "Settings label", gearBox, "•••", INK, 16);
  figma.on(gear, "ON_CLICK", {
    kind: "navigate",
    to: settings,
    transition: { type: "SLIDE_FROM_RIGHT", durationMs: 300, easing: "OUT_CUBIC" },
  });
  const doneBox = { x: 16, y: 56, width: 80, height: 32 };
  const done = figma.rect(settings, "Done", doneBox, GREY, 8);
  label(figma, settings, "Done label", doneBox, "Done ✓", INK, 14);
  figma.on(done, "ON_CLICK", { kind: "back" });
  words(figma, settings, "Title", { x: 24, y: 120 }, "Settings", { size: 24, bold: true });

  return figma;
}

/**
 * The `.fig` drawing features, and an "open link" action: linear, radial, angular and diamond
 * gradients, drop and inner shadows, a layer blur, a background blur, a blend mode.
 */
function figmaFeatures(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");
  const home = figma.frame(page, "Home", { x: 0, y: 0, ...PHONE });
  figma.flowStart(home, "Features");

  const kinds = ["GRADIENT_LINEAR", "GRADIENT_RADIAL", "GRADIENT_ANGULAR", "GRADIENT_DIAMOND"];
  kinds.forEach((kind, i) => {
    const node = figma.rect(home, kind, { x: 16 + i * 88, y: 24, width: 80, height: 80 }, BLUE, 8);
    figma.set(node, { fillPaints: [gradient(kind, "#2563EB", "#F59E0B")] });
  });
  const drop = figma.rect(
    home,
    "Drop shadow",
    { x: 16, y: 136, width: 160, height: 96 },
    "#FFFFFF",
    12,
  );
  figma.set(drop, {
    effects: [effect("DROP_SHADOW", 12, 4), effect("DROP_SHADOW", 2, 1, "#0000001A")],
  });
  const inner = figma.rect(
    home,
    "Inner shadow",
    { x: 199, y: 136, width: 160, height: 96 },
    GREY,
    12,
  );
  figma.set(inner, { effects: [effect("INNER_SHADOW", 8, 4, "#00000066")] });
  const blurred = figma.ellipse(home, "Layer blur", { x: 16, y: 264, width: 96, height: 96 }, BLUE);
  figma.set(blurred, { effects: [effect("FOREGROUND_BLUR", 8)] });
  for (let i = 0; i < 9; i++) {
    const color = i % 2 ? "#F59E0B" : "#1E3A8A";
    figma.rect(home, `Stripe ${i + 1}`, { x: 136 + i * 25, y: 264, width: 25, height: 96 }, color);
  }
  const glass = figma.rect(
    home,
    "Frosted glass",
    { x: 160, y: 288, width: 176, height: 48 },
    "#FFFFFF66",
    12,
  );
  figma.set(glass, { effects: [effect("BACKGROUND_BLUR", 16)] });
  figma.ellipse(home, "Under", { x: 100, y: 392, width: 120, height: 120 }, "#3B82F6");
  const multiply = figma.ellipse(
    home,
    "Multiply",
    { x: 40, y: 392, width: 120, height: 120 },
    "#F59E0B",
  );
  figma.set(multiply, { blendMode: "MULTIPLY" });

  // A mask (an ellipse, by its alpha) over a rectangle; images tiled and cropped.
  const masked = figma.frame(
    home,
    "Masked",
    { x: 240, y: 392, width: 120, height: 120 },
    "#FFFFFF",
  );
  const lens = figma.ellipse(masked, "Lens", { x: 0, y: 0, width: 120, height: 120 }, "#000000");
  figma.set(lens, { mask: true, maskType: "ALPHA" });
  figma.rect(masked, "Behind the lens", { x: 0, y: 0, width: 120, height: 120 }, "#EC4899");
  const checker = checkerPng(8, 2, { r: 0.15, g: 0.39, b: 0.92 }, { r: 1, g: 1, b: 1 });
  const tiled = figma.rect(home, "Tiled", { x: 16, y: 536, width: 160, height: 80 }, GREY);
  figma.set(tiled, { fillPaints: [figma.imagePaint(checker, 16, 16, "TILE", { scale: 1 })] });
  const cropped = figma.rect(home, "Cropped", { x: 199, y: 536, width: 160, height: 80 }, GREY);
  figma.set(cropped, {
    fillPaints: [
      figma.imagePaint(checker, 16, 16, "STRETCH", {
        transform: { m00: 0.5, m01: 0, m02: 0, m10: 0, m11: 0.5, m12: 0 },
      }),
    ],
  });

  const siteBox = { x: 88, y: 640, width: 200, height: 48 };
  const site = figma.rect(home, "Website", siteBox, BLUE, 24);
  label(figma, home, "Website label", siteBox, "Open the website →");
  figma.on(site, "ON_CLICK", { kind: "url", url: "https://folioscope.baxyz.dev" });
  return figma;
}

/** The `.sketch` twin of `navigation`, shaped like a converter's output that Lunacy plays. */
function sketchNavigation(): SketchBuilder {
  const sketch = new SketchBuilder();
  const page = sketch.page("Prototype");
  const home = sketch.artboard(page, "Home", { x: 0, y: 0, ...PHONE });
  const details = sketch.artboard(page, "Details", { x: 475, y: 0, ...PHONE }, "#F9FAFB");
  sketch.flowHome(home);

  sketch.rect(home, "Header", { x: 0, y: 0, width: 375, height: 96 }, GREY);
  sketch.text(home, "Title", { x: 24, y: 50, width: 200, height: 30 }, "Home", {
    name: "Inter-Bold",
    size: 24,
  });
  const openBox = { x: 88, y: 640, width: 200, height: 48 };
  const open = sketch.rect(home, "Open details", openBox, BLUE, 24);
  const openText = "Open details →";
  const openAt = centered(openBox, openText, 16);
  sketch.text(
    home,
    "Open details label",
    { ...openAt, y: 654, height: 20 },
    openText,
    {
      name: "Inter-SemiBold",
      size: 16,
    },
    "#FFFFFF",
  );
  sketch.link(open, details, "slideFromRight");

  const back = sketch.rect(details, "Back", { x: 16, y: 56, width: 80, height: 32 }, GREY, 8);
  sketch.text(details, "Back label", { x: 30, y: 63, width: 60, height: 18 }, "← Back", {
    name: "Inter-SemiBold",
    size: 14,
  });
  sketch.text(details, "Title", { x: 24, y: 120, width: 200, height: 30 }, "Details", {
    name: "Inter-Bold",
    size: 24,
  });
  sketch.link(back, "back");

  return sketch;
}

/**
 * Every Sketch scenario in one file: two pages, a start point on each, links with slides and back;
 * and the drawing features: linear and radial gradients, a drop shadow, a bitmap, a mask.
 */
function sketchFeatures(): SketchBuilder {
  const sketch = new SketchBuilder();
  const page = sketch.page("Prototype");
  const home = sketch.artboard(page, "Home", { x: 0, y: 0, ...PHONE });
  const details = sketch.artboard(page, "Details", { x: 475, y: 0, ...PHONE }, "#F9FAFB");
  sketch.flowHome(home);

  const banner = sketch.rect(home, "Banner", { x: 0, y: 0, width: 375, height: 160 }, BLUE);
  sketch.gradient(banner, 0, "#2563EB", "#7C3AED");
  const glow = sketch.oval(home, "Glow", { x: 24, y: 184, width: 96, height: 96 }, "#F59E0B");
  sketch.gradient(glow, 1, "#FDE68A", "#F59E0B");
  const card = sketch.rect(home, "Card", { x: 144, y: 184, width: 207, height: 96 }, "#FFFFFF", 12);
  sketch.shadow(card, 4, 12, "#00000040");
  sketch.bitmap(
    home,
    "Photo",
    { x: 24, y: 304, width: 120, height: 80 },
    { r: 0.9, g: 0.3, b: 0.3 },
  );
  const avatar = sketch.group(home, "Avatar", { x: 168, y: 304, width: 64, height: 64 });
  sketch.mask(sketch.oval(avatar, "Circle mask", { x: 0, y: 0, width: 64, height: 64 }, "#000000"));
  sketch.rect(avatar, "Square", { x: 0, y: 0, width: 64, height: 64 }, "#EC4899");
  const spin = sketch.oval(home, "Angular", { x: 256, y: 304, width: 64, height: 64 }, BLUE);
  sketch.gradient(spin, 2, "#2563EB", "#F59E0B");
  const inner = sketch.rect(
    home,
    "Inner shadow",
    { x: 24, y: 400, width: 96, height: 64 },
    GREY,
    12,
  );
  sketch.innerShadow(inner, 4, 8, "#00000066");
  const blurred = sketch.oval(home, "Layer blur", { x: 136, y: 400, width: 64, height: 64 }, BLUE);
  sketch.blur(blurred, 0, 4);
  for (let i = 0; i < 6; i++) {
    const stripe = { x: 216 + i * 22, y: 400, width: 22, height: 64 };
    sketch.rect(home, `Stripe ${i + 1}`, stripe, i % 2 ? "#F59E0B" : "#1E3A8A");
  }
  const glass = sketch.rect(
    home,
    "Frosted glass",
    { x: 228, y: 412, width: 108, height: 40 },
    "#FFFFFF66",
    8,
  );
  sketch.blur(glass, 3, 8);
  sketch.rect(home, "Under", { x: 24, y: 488, width: 64, height: 64 }, "#3B82F6");
  const multiply = sketch.oval(
    home,
    "Multiply",
    { x: 56, y: 488, width: 64, height: 64 },
    "#F59E0B",
  );
  sketch.blend(multiply, 2);
  const inside = sketch.rect(
    home,
    "Inside border",
    { x: 144, y: 488, width: 64, height: 64 },
    "#FFFFFF",
    8,
  );
  sketch.border(inside, "#111827", 4, 1);
  const outside = sketch.rect(
    home,
    "Outside border",
    { x: 232, y: 488, width: 64, height: 64 },
    "#FFFFFF",
    8,
  );
  sketch.border(outside, "#111827", 4, 2);
  const faded = sketch.group(home, "Faded", { x: 312, y: 488, width: 48, height: 64 });
  const fade = sketch.rect(faded, "Fade mask", { x: 0, y: 0, width: 48, height: 64 }, "#000000");
  sketch.gradient(fade, 0, "#000000FF", "#00000000");
  sketch.alphaMask(fade);
  sketch.rect(faded, "Faded square", { x: 0, y: 0, width: 48, height: 64 }, "#EC4899");
  const tiles = sketch.rect(home, "Tiles", { x: 256, y: 160, width: 96, height: 16 }, GREY);
  sketch.imageFill(
    tiles,
    checkerPng(4, 2, { r: 0.15, g: 0.39, b: 0.92 }, { r: 1, g: 1, b: 1 }),
    0,
    1,
  );
  sketch.richText(home, "Rich text", { x: 24, y: 576, width: 320, height: 48 }, [
    { text: "Plain, ", font: "Inter-Regular", size: 18, fill: "#111827" },
    { text: "bold blue", font: "Inter-Bold", size: 18, fill: "#2563EB", underline: true },
    { text: ", struck", font: "Inter-Regular", size: 18, fill: "#6B7280", strike: true },
  ]);

  const openBox = { x: 88, y: 640, width: 200, height: 48 };
  const open = sketch.rect(home, "Open details", openBox, BLUE, 24);
  sketchLabel(sketch, home, openBox, "Open details →");
  sketch.link(open, details, "slideFromRight");
  const backBox = { x: 16, y: 56, width: 80, height: 32 };
  const back = sketch.rect(details, "Back", backBox, GREY, 8);
  sketchLabel(sketch, details, backBox, "← Back", INK, 14);
  sketch.link(back, "back", "slideFromLeft");

  const second = sketch.page("Second page");
  const about = sketch.artboard(second, "About", { x: 0, y: 0, ...PHONE });
  sketch.flowHome(about);
  sketch.rect(about, "Logo", { x: 138, y: 300, width: 100, height: 100 }, BLUE, 50);
  sketchLabel(sketch, about, { x: 0, y: 420, width: 375, height: 30 }, "A second page", INK, 20);
  return sketch;
}

/**
 * Symbols: a button whose instances override its label, one of them stretched; a card holding an
 * instance of the button, overridden through the card (its label, then the button itself, swapped
 * for a dark one); a back button whose link lives in its master.
 */
function sketchSymbols(): SketchBuilder {
  const sketch = new SketchBuilder();
  const page = sketch.page("Prototype");
  const home = sketch.artboard(page, "Home", { x: 0, y: 0, ...PHONE });
  const details = sketch.artboard(page, "Details", { x: 475, y: 0, ...PHONE }, "#F9FAFB");
  sketch.flowHome(home);
  const font = { name: "Inter-SemiBold", size: 16 };

  const symbols = sketch.page("Symbols");
  const buttonBox = { x: 0, y: 0, width: 160, height: 48 };
  const labelBox = { x: 24, y: 14, width: 112, height: 20 };
  const button = sketch.symbol(symbols, "Button", buttonBox);
  sketch.rect(button, "Background", buttonBox, BLUE, 24);
  const label = sketch.text(button, "Label", labelBox, "Label", font, "#FFFFFF");
  const dark = sketch.symbol(symbols, "Button/Dark", { ...buttonBox, x: 200 });
  sketch.rect(dark, "Background", buttonBox, INK, 24);
  const darkLabel = sketch.text(dark, "Label", labelBox, "Label", font, "#FFFFFF");

  const cardBox = { x: 0, y: 0, width: 327, height: 120 };
  const card = sketch.symbol(symbols, "Card", { ...cardBox, y: 100 });
  sketch.rect(card, "Background", cardBox, "#DBEAFE", 16);
  sketch.text(card, "Title", { x: 16, y: 16, width: 200, height: 20 }, "A card", font, INK);
  const action = sketch.instance(card, "Action", { ...buttonBox, x: 151, y: 56 }, button);

  const back = sketch.symbol(symbols, "Back", { x: 400, y: 0, width: 80, height: 32 });
  const backArea = sketch.rect(back, "Area", { x: 0, y: 0, width: 80, height: 32 }, GREY, 8);
  sketch.link(backArea, "back");
  sketch.text(back, "Arrow", { x: 12, y: 6, width: 60, height: 20 }, "← Back", font, INK);

  // An instance at its master's size, its label overridden; the link is on the instance.
  const open = sketch.instance(home, "Open details", { ...buttonBox, x: 24, y: 120 }, button);
  sketch.override(open, [label], "stringValue", "Open details");
  sketch.link(open, details, "slideFromRight");
  // Half as large again: the master's layers are scaled.
  const large = { x: 24, y: 200, width: 240, height: 72 };
  sketch.override(sketch.instance(home, "Large", large, button), [label], "stringValue", "Large");
  // The button inside the card, reached through the card.
  const read = sketch.instance(home, "Card", { ...cardBox, x: 24, y: 320 }, card);
  sketch.override(read, [action, label], "stringValue", "Read more");
  const night = sketch.instance(home, "Dark card", { ...cardBox, x: 24, y: 470 }, card);
  sketch.override(night, [action], "symbolID", dark.symbolID);
  sketch.override(night, [action, darkLabel], "stringValue", "Dark");

  sketch.instance(details, "Back", { x: 16, y: 56, width: 80, height: 32 }, back);
  sketch.text(details, "Title", { x: 24, y: 120, width: 200, height: 30 }, "Details", {
    name: "Inter-Bold",
    size: 24,
  });
  return sketch;
}

/** An artboard taller than its viewport: it scrolls under a fixed header; a link at the bottom. */
function sketchScroll(): SketchBuilder {
  const sketch = new SketchBuilder();
  const page = sketch.page("Prototype");
  const feed = sketch.artboard(page, "Feed", { x: 0, y: 0, width: 375, height: 1600 }, "#F9FAFB");
  const details = sketch.artboard(page, "Details", { x: 475, y: 0, ...PHONE });
  sketch.viewport(feed, "iPhone", 375, 812);
  sketch.flowHome(feed);
  for (let i = 0; i < 6; i++) {
    const card = { x: 16, y: 112 + i * 240, width: 343, height: 216 };
    sketch.rect(feed, `Card ${i + 1}`, card, i % 2 ? GREY : "#DBEAFE", 16);
    sketchLabel(sketch, feed, card, `Post ${i + 1}: scroll on`, INK, 18);
  }
  sketch.fixed(sketch.rect(feed, "Header", { x: 0, y: 0, width: 375, height: 96 }, BLUE));
  sketch.fixed(
    sketchLabel(
      sketch,
      feed,
      { x: 0, y: 48, width: 375, height: 30 },
      "Feed, fixed header",
      "#FFFFFF",
      20,
    ),
  );
  const openBox = { x: 88, y: 1520, width: 200, height: 48 };
  const open = sketch.rect(feed, "Open details", openBox, BLUE, 24);
  sketchLabel(sketch, feed, openBox, "Open details →");
  sketch.link(open, details, "slideFromRight");
  const backBox = { x: 16, y: 56, width: 80, height: 32 };
  const back = sketch.rect(details, "Back", backBox, GREY, 8);
  sketchLabel(sketch, details, backBox, "← Back", INK, 14);
  sketch.link(back, "back", "slideFromLeft");
  return sketch;
}

/**
 * Text in two fonts, neither stored in the file: Inter, and a brand font that only a rule can
 * stand in for. Sketch stores no glyphs, so a bake draws nothing without the fonts.
 */
function sketchText(): SketchBuilder {
  const sketch = new SketchBuilder();
  const page = sketch.page("Prototype");
  const home = sketch.artboard(page, "Home", { x: 0, y: 0, ...PHONE });
  sketch.flowHome(home);
  sketch.text(home, "Title", { x: 24, y: 64, width: 240, height: 40 }, "Hello Inter", {
    name: "Inter-Regular",
    size: 32,
  });
  sketch.text(home, "Tagline", { x: 24, y: 128, width: 240, height: 24 }, "Hello Brand", {
    name: "Brand-Bold",
    size: 20,
  });
  return sketch;
}

/** The `.penpot` twin of `navigation`. */
function penpotNavigation(): PenpotBuilder {
  const penpot = new PenpotBuilder("Navigation");
  const page = penpot.page("Prototype");
  const home = penpot.board(page, "Home", { x: 0, y: 0, ...PHONE });
  const details = penpot.board(page, "Details", { x: 475, y: 0, ...PHONE }, "#F9FAFB");
  penpot.flow(page, home, "Main flow");

  penpot.rect(page, home, "Header", { x: 0, y: 0, width: 375, height: 96 }, GREY);
  penpot.text(page, home, "Title", { x: 24, y: 50, width: 200, height: 30 }, [
    { text: "Home", family: "Inter", weight: 700, size: 24, color: INK },
  ]);
  const open = penpot.rect(
    page,
    home,
    "Open details",
    { x: 88, y: 640, width: 200, height: 48 },
    BLUE,
    24,
  );
  penpot.navigate(open, details, { animationType: "dissolve", duration: 300, easing: "ease-out" });
  const openText = "Open details →";
  const openAt = centered({ x: 88, y: 640, width: 200, height: 48 }, openText, 16);
  penpot.text(page, home, "Open details label", { ...openAt, y: 654, height: 20 }, [
    { text: openText, family: "Inter", weight: 600, size: 16, color: "#FFFFFF" },
  ]);

  const back = penpot.rect(
    page,
    details,
    "Back",
    { x: 491, y: 56, width: 80, height: 32 },
    GREY,
    8,
  );
  penpot.back(back);
  penpot.text(page, details, "Back label", { x: 505, y: 63, width: 60, height: 18 }, [
    { text: "← Back", family: "Inter", weight: 600, size: 14, color: INK },
  ]);
  penpot.text(page, details, "Title", { x: 499, y: 120, width: 200, height: 30 }, [
    { text: "Details", family: "Inter", weight: 700, size: 24, color: INK },
  ]);

  return penpot;
}

/**
 * Every Penpot scenario in one file: two pages and three flows; a splash that leaves after a
 * delay; click, press and hover (mouse enter and leave); overlays centred, manual and toggled,
 * closed from inside; a link; and the drawing features: linear and radial gradients, a drop
 * shadow, a path, an image, a masked group, dashed strokes, and text in two weights.
 */
function penpotFeatures(): PenpotBuilder {
  const penpot = new PenpotBuilder("Features");
  const page = penpot.page("Prototype");
  const splash = penpot.board(page, "Splash", { x: 0, y: 0, ...PHONE }, "#1E3A8A");
  const home = penpot.board(page, "Home", { x: 475, y: 0, ...PHONE });
  const details = penpot.board(page, "Details", { x: 950, y: 0, ...PHONE }, "#F9FAFB");
  const menu = penpot.board(page, "Menu", { x: 1425, y: 0, width: 280, height: 320 });
  const tip = penpot.board(page, "Tip", { x: 1425, y: 400, width: 200, height: 80 }, "#111827");
  penpotLabel(
    penpot,
    page,
    splash,
    { x: 0, y: 380, width: 375, height: 40 },
    "Penpot, 1.5 s…",
    "#FFFFFF",
    28,
  );
  penpotLabel(penpot, page, tip, { x: 1425, y: 400, width: 200, height: 80 }, "A tip, on hover");
  penpot.flow(page, splash, "Main flow");
  penpot.flow(page, home, "Skip the splash");

  penpot.interact(splash, {
    eventType: "after-delay",
    delay: 1500,
    actionType: "navigate",
    destination: home.id,
    animation: { animationType: "dissolve", duration: 300, easing: "ease-in-out" },
  });

  // Drawing.
  penpot.shape(
    page,
    home,
    "Banner",
    "rect",
    { x: 475, y: 0, width: 375, height: 160 },
    {
      fills: [
        {
          fillOpacity: 1,
          fillColorGradient: {
            type: "linear",
            startX: 0,
            startY: 0.5,
            endX: 1,
            endY: 0.5,
            width: 1,
            stops: [
              { color: "#2563EB", opacity: 1, offset: 0 },
              { color: "#7C3AED", opacity: 1, offset: 1 },
            ],
          },
        },
      ],
    },
  );
  penpot.shape(
    page,
    home,
    "Glow",
    "circle",
    { x: 499, y: 184, width: 96, height: 96 },
    {
      fills: [
        {
          fillOpacity: 1,
          fillColorGradient: {
            type: "radial",
            startX: 0.5,
            startY: 0.5,
            endX: 1,
            endY: 0.5,
            width: 1,
            stops: [
              { color: "#FDE68A", opacity: 1, offset: 0 },
              { color: "#F59E0B", opacity: 1, offset: 1 },
            ],
          },
        },
      ],
    },
  );
  penpot.shape(
    page,
    home,
    "Card",
    "rect",
    { x: 619, y: 184, width: 207, height: 96 },
    {
      r1: 12,
      r2: 12,
      r3: 12,
      r4: 12,
      shadow: [
        {
          id: "s",
          style: "drop-shadow",
          offsetX: 0,
          offsetY: 4,
          blur: 12,
          spread: 0,
          hidden: false,
          color: { color: "#000000", opacity: 0.25 },
        },
      ],
      strokes: [
        {
          strokeColor: "#9CA3AF",
          strokeOpacity: 1,
          strokeWidth: 2,
          strokeStyle: "dashed",
          strokeAlignment: "center",
        },
      ],
    },
  );
  penpot.shape(
    page,
    home,
    "Arrow",
    "path",
    { x: 499, y: 304, width: 48, height: 48 },
    {
      content: [
        { command: "move-to", params: { x: 499, y: 304 } },
        { command: "line-to", params: { x: 547, y: 328 } },
        { command: "line-to", params: { x: 499, y: 352 } },
        { command: "close-path", params: {} },
      ],
      fills: [{ fillColor: "#10B981", fillOpacity: 1 }],
    },
  );
  penpot.image(
    page,
    home,
    "Photo",
    { x: 571, y: 304, width: 120, height: 80 },
    { r: 0.9, g: 0.3, b: 0.3 },
  );
  const masked = penpot.shape(
    page,
    home,
    "Avatar",
    "group",
    { x: 715, y: 304, width: 64, height: 64 },
    {
      maskedGroup: true,
      fills: [],
    },
  );
  // The mask is the group's first shape, at the bottom of the list: added last.
  penpot.shape(
    page,
    masked,
    "Square",
    "rect",
    { x: 715, y: 304, width: 64, height: 64 },
    {
      fills: [{ fillColor: "#EC4899", fillOpacity: 1 }],
    },
  );
  penpot.shape(page, masked, "Circle mask", "circle", { x: 715, y: 304, width: 64, height: 64 });
  // Effects: inner shadow, layer blur, blend mode, inside and outside strokes, a path stored as
  // SVG path data, and an imported SVG element (svg-raw).
  penpot.shape(
    page,
    home,
    "Inner",
    "rect",
    { x: 499, y: 480, width: 64, height: 48 },
    {
      fills: [{ fillColor: "#E5E7EB", fillOpacity: 1 }],
      shadow: [
        {
          id: "i",
          style: "inner-shadow",
          offsetX: 0,
          offsetY: 4,
          blur: 8,
          spread: 0,
          hidden: false,
          color: { color: "#000000", opacity: 0.4 },
        },
      ],
    },
  );
  penpot.shape(
    page,
    home,
    "Blurred",
    "circle",
    { x: 579, y: 480, width: 48, height: 48 },
    {
      fills: [{ fillColor: "#2563EB", fillOpacity: 1 }],
      blur: { id: "b", type: "layer-blur", value: 4, hidden: false },
    },
  );
  penpot.shape(
    page,
    home,
    "Screen",
    "circle",
    { x: 611, y: 480, width: 48, height: 48 },
    {
      fills: [{ fillColor: "#F59E0B", fillOpacity: 1 }],
      blendMode: "screen",
    },
  );
  penpot.shape(
    page,
    home,
    "Inner stroke",
    "rect",
    { x: 675, y: 480, width: 48, height: 48 },
    {
      strokes: [
        { strokeColor: "#111827", strokeOpacity: 1, strokeWidth: 4, strokeAlignment: "inner" },
      ],
    },
  );
  penpot.shape(
    page,
    home,
    "Outer stroke",
    "rect",
    { x: 739, y: 480, width: 48, height: 48 },
    {
      strokes: [
        {
          strokeColor: "#111827",
          strokeOpacity: 1,
          strokeWidth: 4,
          strokeAlignment: "outer",
          strokeCapStart: "round",
          strokeCapEnd: "round",
        },
      ],
    },
  );
  penpot.shape(
    page,
    home,
    "Check",
    "path",
    { x: 803, y: 480, width: 32, height: 24 },
    {
      content: "M803.0,492.0L813.0,502.0L835.0,480.0",
      fills: [],
      strokes: [
        {
          strokeColor: "#10B981",
          strokeOpacity: 1,
          strokeWidth: 3,
          strokeCapStart: "round",
          strokeCapEnd: "round",
        },
      ],
    },
  );
  const svgText = penpot.shape(
    page,
    home,
    "svg-text",
    "svg-raw",
    { x: 475, y: 0, width: 375, height: 812 },
    {
      svgViewbox: { x: 0, y: 0, width: 375, height: 812, x1: 0, y1: 0, x2: 375, y2: 812 },
      content: {
        tag: "text",
        attrs: {
          x: "24",
          y: "548",
          fontFamily: "Inter, sans-serif",
          fontSize: "14",
          fill: "#6B7280",
        },
        content: ["Imported SVG text"],
      },
      fills: [{ fillColor: "#6B7280" }],
    },
  );
  penpot.shape(
    page,
    svgText,
    "Imported SVG text",
    "svg-raw",
    { x: 475, y: 0, width: 375, height: 812 },
    {
      content: "Imported SVG text",
    },
  );
  penpot.shape(
    page,
    home,
    "svg-path",
    "svg-raw",
    { x: 475, y: 0, width: 375, height: 812 },
    {
      svgViewbox: { x: 0, y: 0, width: 375, height: 812, x1: 0, y1: 0, x2: 375, y2: 812 },
      content: {
        tag: "rect",
        attrs: { x: "300", y: "536", width: "40", height: "16", rx: "4", fill: "#EC4899" },
      },
    },
  );
  penpot.text(page, home, "Title", { x: 499, y: 400, width: 327, height: 80 }, [
    { text: "Hello Inter", family: "Inter", size: 24, color: "#111827" },
    {
      text: "Bold and blue",
      family: '"Inter"',
      weight: 700,
      size: 18,
      color: "#2563EB",
      decoration: "underline",
    },
  ]);

  // Prototype.
  const open = penpot.rect(
    page,
    home,
    "Open details",
    { x: 563, y: 560, width: 200, height: 48 },
    BLUE,
    24,
  );
  penpot.navigate(open, details, {
    animationType: "slide",
    duration: 300,
    easing: "ease-out",
    way: "in",
    direction: "left",
  });
  penpotLabel(penpot, page, home, { x: 563, y: 560, width: 200, height: 48 }, "Open details →");
  penpotLabel(penpot, page, home, { x: 563, y: 624, width: 200, height: 48 }, "Hold me", INK);
  penpotLabel(penpot, page, home, { x: 563, y: 688, width: 200, height: 48 }, "Hover me", INK);
  penpotLabel(penpot, page, home, { x: 563, y: 752, width: 200, height: 32 }, "Website →", INK, 14);
  penpotLabel(penpot, page, home, { x: 795, y: 40, width: 40, height: 40 }, "•••", INK);
  const hold = penpot.rect(
    page,
    home,
    "Hold me",
    { x: 563, y: 624, width: 200, height: 48 },
    GREY,
    24,
  );
  penpot.interact(hold, {
    eventType: "mouse-press",
    actionType: "navigate",
    destination: details.id,
  });
  const hover = penpot.rect(
    page,
    home,
    "Hover me",
    { x: 563, y: 688, width: 200, height: 48 },
    GREY,
    24,
  );
  penpot.interact(hover, {
    eventType: "mouse-enter",
    actionType: "open-overlay",
    destination: tip.id,
    overlayPosType: "manual",
    overlayPosition: { x: 0, y: -96 },
    closeClickOutside: false,
    positionRelativeTo: hover.id,
  });
  penpot.interact(hover, {
    eventType: "mouse-leave",
    actionType: "close-overlay",
    destination: tip.id,
  });
  const more = penpot.rect(
    page,
    home,
    "Menu button",
    { x: 795, y: 40, width: 40, height: 40 },
    GREY,
    20,
  );
  penpot.interact(more, {
    eventType: "click",
    actionType: "toggle-overlay",
    destination: menu.id,
    overlayPosType: "center",
    closeClickOutside: true,
    backgroundOverlay: true,
  });
  const site = penpot.rect(
    page,
    home,
    "Website",
    { x: 563, y: 752, width: 200, height: 32 },
    GREY,
    8,
  );
  penpot.interact(site, {
    eventType: "click",
    actionType: "open-url",
    url: "https://folioscope.baxyz.dev",
  });
  const close = penpot.rect(
    page,
    menu,
    "Close",
    { x: 1449, y: 248, width: 232, height: 48 },
    BLUE,
    24,
  );
  penpot.interact(close, { eventType: "click", actionType: "close-overlay", destination: menu.id });
  penpotLabel(penpot, page, menu, { x: 1449, y: 248, width: 232, height: 48 }, "Close ×");
  const back = penpot.rect(
    page,
    details,
    "Back",
    { x: 966, y: 56, width: 80, height: 32 },
    GREY,
    8,
  );
  penpot.back(back);
  penpotLabel(penpot, page, details, { x: 966, y: 56, width: 80, height: 32 }, "← Back", INK, 14);

  const second = penpot.page("Second page");
  const about = penpot.board(second, "About", { x: 0, y: 0, ...PHONE });
  penpot.flow(second, about, "About flow");
  penpot.rect(second, about, "Logo", { x: 138, y: 300, width: 100, height: 100 }, BLUE, 50);
  return penpot;
}

/** The `.xd` twin of `navigation`: a slide, and a timed auto-animate back. */
function xdNavigation(): XdBuilder {
  const xd = new XdBuilder("Navigation");
  const home = xd.artboard("Home", { x: 0, y: 0, ...PHONE });
  const details = xd.artboard("Details", { x: 475, y: 0, ...PHONE }, "#F9FAFB");
  xd.start(home);

  xd.rect(home, "Header", { x: 0, y: 0, width: 375, height: 96 }, GREY);
  xd.text(home, "Title", { x: 24, y: 74 }, "Home", { family: "Inter", style: "Bold", size: 24 });
  const openBox = { x: 88, y: 640, width: 200, height: 48 };
  const open = xd.rect(home, "Open details", openBox, BLUE, 24);
  const openText = "Open details →";
  xd.text(
    home,
    "Open details label",
    { x: centered(openBox, openText, 16).x, y: 670 },
    openText,
    {
      family: "Inter",
      style: "Semi Bold",
      size: 16,
    },
    "#FFFFFF",
  );
  xd.link(open, details, { transition: "slide-left", easing: "ease-out" });

  const back = xd.rect(details, "Back", { x: 16, y: 56, width: 80, height: 32 }, GREY, 8);
  xd.text(details, "Back label", { x: 30, y: 77 }, "← Back", {
    family: "Inter",
    style: "Semi Bold",
    size: 14,
  });
  xd.text(details, "Title", { x: 24, y: 144 }, "Details", {
    family: "Inter",
    style: "Bold",
    size: 24,
  });
  xd.link(back, home, { transition: "dissolve" });
  xd.circle(details, "Dot", { x: 150, y: 300, width: 75, height: 75 }, BLUE);

  return xd;
}

/** An artboard taller than the screen: it scrolls, and its last link shows only at the bottom. */
function xdScroll(): XdBuilder {
  const xd = new XdBuilder("Scroll");
  const feed = xd.artboard("Feed", { x: 0, y: 0, width: 375, height: 1600 }, "#F9FAFB", 812);
  const details = xd.artboard("Details", { x: 475, y: 0, ...PHONE }, "#FFFFFF");
  xd.start(feed);
  for (let i = 0; i < 6; i++) {
    xd.rect(
      feed,
      `Card ${i + 1}`,
      { x: 16, y: 16 + i * 240, width: 343, height: 216 },
      i % 2 ? GREY : "#DBEAFE",
      16,
    );
  }
  const open = xd.rect(feed, "Open details", { x: 88, y: 1500, width: 200, height: 48 }, BLUE, 24);
  xd.link(open, details, { transition: "slide-left", easing: "ease-out" });
  const back = xd.rect(details, "Back", { x: 16, y: 56, width: 80, height: 32 }, GREY, 8);
  xd.link(back, feed, { transition: "dissolve" });
  return xd;
}

/** A bottom sheet opened over the screen at a position, and closed with "previous artboard". */
function xdOverlay(): XdBuilder {
  const xd = new XdBuilder("Overlay");
  const home = xd.artboard("Home", { x: 0, y: 0, ...PHONE });
  const sheet = xd.artboard("Sheet", { x: 475, y: 0, width: 375, height: 363 }, "#F9FAFB");
  xd.start(home);
  const open = xd.rect(home, "Open sheet", { x: 88, y: 640, width: 200, height: 48 }, BLUE, 24);
  xd.link(open, sheet, {
    action: "overlay-transition",
    transition: "slide-up",
    position: { x: 0, y: 449 },
  });
  const close = xd.rect(sheet, "Close", { x: 88, y: 24, width: 200, height: 48 }, GREY, 24);
  xd.link(close, home, { action: "previous-artboard" });
  return xd;
}

/**
 * Every XD scenario in one file: a splash that leaves after a delay, taps with slides and
 * auto-animate, an overlay; and the drawing features: linear and radial gradients, a drop
 * shadow, an image fill, a clip path.
 */
function xdFeatures(): XdBuilder {
  const xd = new XdBuilder("Features");
  const splash = xd.artboard("Splash", { x: 0, y: 0, ...PHONE }, "#1E3A8A");
  const home = xd.artboard("Home", { x: 475, y: 0, ...PHONE });
  const details = xd.artboard("Details", { x: 950, y: 0, ...PHONE }, "#F9FAFB");
  xd.start(splash);
  xd.link(splash, home, { trigger: "time", delay: 1.5, transition: "dissolve" });

  const banner = xd.rect(home, "Banner", { x: 0, y: 0, width: 375, height: 160 }, BLUE);
  xd.style(banner, { fill: xd.gradientFill("linear", "#2563EB", "#7C3AED") });
  const glow = xd.circle(home, "Glow", { x: 24, y: 184, width: 96, height: 96 }, "#F59E0B");
  xd.style(glow, { fill: xd.gradientFill("radial", "#FDE68A", "#F59E0B") });
  const card = xd.rect(home, "Card", { x: 144, y: 184, width: 207, height: 96 }, "#FFFFFF", 12);
  xd.style(card, xd.dropShadow(4, 12, "#000000", 0.25));
  xd.image(home, "Photo", { x: 24, y: 304, width: 120, height: 80 }, { r: 0.9, g: 0.3, b: 0.3 });
  xd.clippedCircle(home, "Avatar", { x: 168, y: 304, width: 64, height: 64 }, "#EC4899");
  // Effects: an object blur, a background blur over stripes, a blend mode, an image fit whole,
  // and underlined text.
  const blurred = xd.circle(home, "Object blur", { x: 256, y: 304, width: 64, height: 64 }, BLUE);
  xd.style(blurred, {
    filters: [
      { type: "uxdesign#blur", visible: true, params: { blurAmount: 4, backgroundEffect: false } },
    ],
  });
  for (let i = 0; i < 6; i++) {
    const stripe = { x: 24 + i * 22, y: 400, width: 22, height: 64 };
    xd.rect(home, `Stripe ${i + 1}`, stripe, i % 2 ? "#F59E0B" : "#1E3A8A");
  }
  const glass = xd.rect(
    home,
    "Frosted glass",
    { x: 36, y: 412, width: 108, height: 40 },
    "#FFFFFF",
    8,
  );
  xd.style(glass, {
    opacity: 0.6,
    filters: [
      {
        type: "uxdesign#blur",
        visible: true,
        params: { blurAmount: 8, brightnessAmount: 0, fillOpacity: 0.4, backgroundEffect: true },
      },
    ],
  });
  xd.rect(home, "Under", { x: 176, y: 400, width: 64, height: 64 }, "#3B82F6");
  const multiply = xd.circle(
    home,
    "Multiply",
    { x: 208, y: 400, width: 64, height: 64 },
    "#F59E0B",
  );
  xd.style(multiply, { blendMode: "multiply" });
  const fit = xd.image(
    home,
    "Fit",
    { x: 288, y: 400, width: 64, height: 32 },
    { r: 0.2, g: 0.6, b: 0.3 },
  );
  const fill = (fit.style as { fill: { pattern: { meta: { ux: Record<string, unknown> } } } }).fill;
  fill.pattern.meta.ux.scaleBehavior = "fit";
  const label = xd.text(home, "Underlined", { x: 24, y: 520 }, "Underlined Inter", {
    family: "Inter",
    style: "Regular",
    size: 18,
  });
  const ranged = (label.meta as { ux: { rangedStyles: Record<string, unknown>[] } }).ux
    .rangedStyles;
  ranged[0]!.underline = true;

  const openBox = { x: 88, y: 640, width: 200, height: 48 };
  const open = xd.rect(home, "Open details", openBox, BLUE, 24);
  xdLabel(xd, home, openBox, "Open details →");
  xd.link(open, details, { action: "auto-animate", easing: "ease-in-out", duration: 0.4 });
  const peekBox = { x: 88, y: 720, width: 200, height: 32 };
  const peek = xd.rect(home, "Peek", peekBox, GREY, 16);
  xdLabel(xd, home, peekBox, "Peek: hover me", INK, 14);
  xd.link(peek, details, { trigger: "hover", transition: "dissolve" });
  xdLabel(xd, splash, { x: 0, y: 380, width: 375, height: 40 }, "Adobe XD, 1.5 s…", "#FFFFFF", 28);
  const backBox = { x: 16, y: 56, width: 80, height: 32 };
  const back = xd.rect(details, "Back", backBox, GREY, 8);
  xdLabel(xd, details, backBox, "← Back", INK, 14);
  xd.link(back, home, { action: "previous-artboard" });
  return xd;
}

/** Text in Inter, which an `.xd` does not carry: a bake draws nothing without the font. */
function xdText(): XdBuilder {
  const xd = new XdBuilder("Text");
  const home = xd.artboard("Home", { x: 0, y: 0, ...PHONE });
  xd.start(home);
  xd.text(home, "Title", { x: 24, y: 96 }, "Hello Inter", {
    family: "Inter",
    style: "Regular",
    size: 32,
  });
  return xd;
}

/**
 * Instance swaps, as a design system uses them: a header holds an inactive link and a gear icon;
 * on this screen it swaps the link for its active variant, whose icon a property of its own hides,
 * and the icon for a person. Drawn from the components alone, the gear and the inactive link's
 * icon would show instead.
 */
function instances(): FigmaBuilder {
  const figma = new FigmaBuilder();
  const page = figma.page("Prototype");
  const library = figma.page("Components");

  const icons = figma.componentSet(
    library,
    "Icon",
    { x: 0, y: 0, width: 120, height: 72 },
    "Shape",
    ["Gear", "Person"],
  );
  const box = { width: 24, height: 24 };
  const gear = figma.variant(icons, "Shape=Gear", { x: 16, y: 24, ...box }, "#DC2626", 4);
  const person = figma.variant(icons, "Shape=Person", { x: 72, y: 24, ...box }, "#16A34A", 12);

  // Each variant of the link shows its icon by a property of its own, as Figma stores them.
  const links = figma.componentSet(
    library,
    "Link",
    { x: 200, y: 0, width: 160, height: 136 },
    "State",
    ["Inactive", "Active"],
  );
  const link = { width: 120, height: 40 };
  const inactive = figma.variant(links, "State=Inactive", { x: 20, y: 20, ...link }, GREY, 8);
  const active = figma.variant(links, "State=Active", { x: 20, y: 76, ...link }, BLUE, 8);
  const inactiveIcon = figma.instance(inactive, gear, "icon", { x: 8, y: 8, ...box });
  figma.showWhen(inactiveIcon, { sessionID: 9, localID: 1 });
  const activeIcon = figma.instance(active, gear, "icon", { x: 8, y: 8, ...box });
  figma.showWhen(activeIcon, { sessionID: 9, localID: 2 });

  const header = figma.componentSet(
    library,
    "Header",
    { x: 400, y: 0, width: 375, height: 100 },
    "Kind",
    ["Default"],
  );
  const bar = figma.variant(header, "Kind=Default", { x: 0, y: 20, width: 375, height: 60 }, INK);
  const tab = figma.instance(bar, inactive, "Tab", { x: 16, y: 10, ...link });
  const account = figma.instance(bar, gear, "Account", { x: 335, y: 18, ...box });

  const home = figma.frame(page, "Home", { x: 0, y: 0, ...PHONE });
  figma.flowStart(home, "Instances flow");
  const top = figma.instance(home, bar, "Header", { x: 0, y: 0, width: 375, height: 60 });
  // The tab is the active one, with its icon hidden; the account icon is a person.
  figma.override(top, [tab], {
    overriddenSymbolID: active,
    componentPropAssignments: [
      { defID: { sessionID: 9, localID: 2 }, value: { boolValue: false } },
    ],
  });
  figma.override(top, [account], { overriddenSymbolID: person });
  return figma;
}

const fixtures: Record<string, () => { toBytes(): Uint8Array }> = {
  "figma/navigation.fig": navigation,
  "figma/components.fig": components,
  "figma/instances.fig": instances,
  "figma/overlay.fig": overlay,
  "figma/smart-animate.fig": smartAnimate,
  "figma/scroll.fig": scroll,
  "figma/triggers.fig": triggers,
  "figma/flows-and-pages.fig": flowsAndPages,
  "figma/features.fig": figmaFeatures,
  "sketch/navigation.sketch": sketchNavigation,
  "sketch/text.sketch": sketchText,
  "sketch/features.sketch": sketchFeatures,
  "sketch/scroll.sketch": sketchScroll,
  "sketch/symbols.sketch": sketchSymbols,
  "penpot/navigation.penpot": penpotNavigation,
  "penpot/features.penpot": penpotFeatures,
  "xd/navigation.xd": xdNavigation,
  "xd/overlay.xd": xdOverlay,
  "xd/scroll.xd": xdScroll,
  "xd/text.xd": xdText,
  "xd/features.xd": xdFeatures,
};

for (const [path, build] of Object.entries(fixtures)) {
  const out = join(FIXTURES, path);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, build().toBytes());
  console.log(`wrote fixtures/${path}`);
}
