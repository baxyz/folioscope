// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The full player's part: bakes a raw design file in the browser, in a Web Worker, with the same
 * WebAssembly bake as `folioscope/vite`. `<folioscope-player>` loads it only when `src` is a raw
 * file with no `.folio` next to it.
 */
import { requestWorker, type WorkerReply } from "helpers4/browser";

/** The steps of an in-browser bake, reported as `folioscope:progress` events. */
export type Stage = "download" | "fonts" | "cache" | "bake";

/**
 * A font the page gives (`<folioscope-font>`, `registerFont()`): its file, by `url` or `data`, and
 * the family, weight and style to use for it in place of the ones its file declares.
 */
export interface FontDeclaration {
  /** Where to fetch the font file: an absolute URL. */
  url?: string;
  /** The font file, when the page already has its bytes. */
  data?: Uint8Array;
  /** A family name the font also answers to, besides its own. */
  family?: string;
  /** Family names or patterns (`SF Pro*`) it also answers to: it stands in for them. */
  match?: string[];
  /** The weight it is, when the file says otherwise. */
  weight?: number;
  /** Whether it is italic, when the file says otherwise. */
  italic?: boolean;
  /**
   * A folder of fonts (absolute URL, ending with `/`) with the `folioscope-fonts.json` manifest
   * `folioscope fonts` writes: each font is fetched only when the design uses its family.
   */
  base?: string;
  /** A stylesheet (absolute URL) whose `@font-face` rules give the fonts, fetched when used. */
  css?: string;
}

/** What `bakeInBrowser` takes besides the file's URL. */
export interface BakeInBrowserOptions {
  /** The pixel density to bake, 1 or 2: one is enough for the screen at hand. */
  density: number;
  /** Fonts for text the file stores no glyphs for. */
  fonts?: FontDeclaration[];
  onProgress?: (stage: Stage) => void;
}

/** The result of `bakeInBrowser`. */
export interface BakedInBrowser {
  /** The `.folio` folder's files by path: `index.json`, `layers/…`. */
  files: Map<string, Uint8Array>;
  /** Fonts some text needed and was not given, and fonts that could not be loaded. */
  missingFonts: string[];
}

/** The one message the page posts to the worker: what to bake. */
export interface BakeRequest {
  url: string;
  density: number;
  fonts: FontDeclaration[];
}

/**
 * What the worker answers: the files of the `.folio` folder as `[path, bytes]` pairs, whose
 * buffers are transferred to the page, not copied.
 */
export interface BakeResult {
  files: [string, Uint8Array][];
  missingFonts: string[];
}

/** Messages from the worker to the page. */
export type BakeMessage = WorkerReply<BakeResult, Stage>;

/** Bakes the design file at `url` (absolute) into the files of a `.folio` folder. */
export async function bakeInBrowser(
  url: string,
  options: BakeInBrowserOptions,
): Promise<BakedInBrowser> {
  const request: BakeRequest = { url, density: options.density, fonts: options.fonts ?? [] };
  const { files, missingFonts } = await requestWorker<BakeRequest, BakeResult, Stage>(
    () =>
      new URL(import.meta.url).origin === globalThis.location?.origin
        ? new Worker(new URL("./worker.mjs", import.meta.url), { type: "module" })
        : crossOriginWorker(new URL("./worker.mjs", import.meta.url)),
    request,
    { onProgress: options.onProgress },
  );
  return { files: new Map(files), missingFonts };
}

/**
 * Browsers only start a worker from a script of the page's origin. When the player is loaded
 * from another origin (a CDN), the worker is started from a `blob:` module, which belongs to the
 * page, and whose only line imports the real worker from the CDN. The worker then fetches its
 * WebAssembly from the CDN too, which the CDN must allow with CORS headers.
 */
function crossOriginWorker(url: URL): Worker {
  const shim = new Blob([`import ${JSON.stringify(url.href)};`], { type: "text/javascript" });
  return new Worker(URL.createObjectURL(shim), { type: "module" });
}
