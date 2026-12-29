// SPDX-License-Identifier: AGPL-3.0-or-later
// What the lite player hands to the browser from an `index.json` it did not write: an animation's
// timing and a colour. Whatever the file holds, the browser must take it.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import type { Transition } from "../src/folio.ts";
import { colour, timing } from "../src/lite.ts";

/** A dissolve of `durationMs` with this easing, which need not be one the format allows. */
function transition(easing: unknown, durationMs: unknown = 300): Transition {
  return { kind: { type: "dissolve" }, durationMs, easing } as Transition;
}

describe("timing", () => {
  test("keeps a duration and a curve the browser takes", () => {
    expect(timing(transition({ type: "easeIn" }))).toEqual({ duration: 300, easing: "ease-in" });
    expect(timing(transition({ type: "cubicBezier", points: [0.2, -0.5, 0.8, 1.5] }))).toEqual({
      duration: 300,
      easing: "cubic-bezier(0.2, -0.5, 0.8, 1.5)",
    });
  });

  test("a spring lasts as long as it takes to settle", () => {
    const { duration, easing } = timing(
      transition({ type: "spring", mass: 1, stiffness: 100, damping: 15 }),
    );
    expect(duration).toBeGreaterThan(300);
    expect(duration).toBeLessThan(10_000);
    expect(easing).toMatch(/^linear\(/);
    // A spring that gives no measure is the one helpers4 takes by default.
    expect(timing(transition({ type: "spring" })).easing).toMatch(/^linear\(/);
  });

  test("a curve that leaves 0–1 in time is brought back into it", () => {
    expect(timing(transition({ type: "cubicBezier", points: [-1, 0, 2, 1] })).easing).toBe(
      "cubic-bezier(0, 0, 1, 1)",
    );
  });

  test("a curve that is not one eases out", () => {
    for (const easing of [
      { type: "cubicBezier", points: [0, 0, Number.NaN, 1] },
      { type: "cubicBezier", points: [0, 0, 1] },
      { type: "cubicBezier", points: "0, 0); background: url(//example.org" },
      { type: "cubicBezier" },
      { type: "spring", mass: 0, stiffness: 100, damping: 15 },
      { type: "spring", mass: 1, stiffness: -100, damping: 15 },
      { type: "spring", mass: 1, stiffness: 100, damping: Number.NaN },
      // Too large to compute with: the spring is not a number anywhere.
      { type: "spring", mass: 1e200, stiffness: 1e200, damping: 1 },
      { type: "unknown" },
      undefined,
    ]) {
      expect(timing(transition(easing)), JSON.stringify(easing)).toEqual({
        duration: 300,
        easing: "ease-out",
      });
    }
  });

  test("a duration is neither negative, nor endless, nor something else than a number", () => {
    const linear = { type: "linear" };
    for (const durationMs of [-300, Number.NaN, "300", null]) {
      expect(timing(transition(linear, durationMs)).duration, String(durationMs)).toBe(0);
    }
    expect(timing(transition(linear, Number.POSITIVE_INFINITY)).duration).toBe(0);
    expect(timing(transition(linear, 3_600_000)).duration).toBe(10_000);
    // A spring too soft to settle: cut at the longest a transition lasts.
    const soft = { type: "spring", mass: 1e9, stiffness: 1, damping: 1e-9 };
    expect(timing(transition(soft)).duration).toBe(10_000);
  });
});

describe("colour", () => {
  test("takes the colours a bake writes", () => {
    for (const value of ["#fff", "#1a2B3c", "#00000033", "rgb(37 99 235)", "rgb(0 0 0 / 0.502)"]) {
      expect(colour(value)).toBe(value);
    }
  });

  // The folders the site serves are baked from the fixtures by the crate: what the player takes
  // for a colour must be what the bake writes for one.
  test("takes every colour of the prototypes baked for the site", () => {
    const folios = new URL("../../../apps/site/public/folio/", import.meta.url);
    const colours = readdirSync(folios).flatMap((folio) => {
      const index = readFileSync(new URL(`${folio}/index.json`, folios), "utf8");
      return [...index.matchAll(/"(?:fill|backdrop)":"([^"]*)"/g)].map((m) => m[1]!);
    });
    expect(colours.length).toBeGreaterThan(10);
    expect(colours.filter((value) => colour(value) !== value)).toEqual([]);
  });

  test("leaves out anything else", () => {
    for (const value of [
      "url(https://example.org/pixel)",
      "#fff url(https://example.org/pixel)",
      "red",
      "#ggg",
      "rgb(0 0 0 / 1) url(https://example.org/pixel)",
      "rgb(var(--x) 0 0)",
      "",
      undefined,
      42 as unknown as string,
    ]) {
      expect(colour(value), String(value)).toBeUndefined();
    }
  });
});
