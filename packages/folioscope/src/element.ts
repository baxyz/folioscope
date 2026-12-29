// SPDX-License-Identifier: AGPL-3.0-or-later
// The `<folioscope-player>` custom element (docs/spec/player.md). It loads a `.folio`, or has the
// full player (full/, imported on demand) bake a raw design file; it then asks the runtime
// (runtime.ts, no DOM) which frame to show and draws it with lite.ts, which builds the frame's DOM
// and plays the transitions.
import {
  type Action,
  type FolioIndex,
  type FolioFrame,
  type Layer,
  type OverlaySettings,
  type Point,
  type Rect,
  SUPPORTED_FOLIO,
  SUPPORTED_IR,
} from "./folio.ts";
import { CONTROLS_STYLE, Controls } from "./controls.ts";
import { mediaTypeOfPath } from "helpers4/binary";
import { fetchJson } from "helpers4/fetch";
import { contains, fitContain } from "helpers4/geometry";
import { thumbHashToDataURL } from "thumbhash";
import {
  colour,
  decoded,
  type HoldKind,
  play,
  playOverlay,
  type Part,
  playSmart,
  renderFrame,
  scrollFrame,
  shifted,
} from "./lite.ts";
import type { FontDeclaration } from "./full/index.ts";
import { linkTarget } from "./link.ts";
import { type OpenOverlay, Runtime, type Step } from "./runtime.ts";

/** The name the element is registered under. */
export const TAG_NAME = "folioscope-player";

/** What `registerFont()` takes; the same as the attributes of `<folioscope-font>`. */
export interface FontRegistration {
  /** URL of the font file. */
  src?: string;
  /** The font file, when its bytes are already loaded. */
  data?: ArrayBuffer | Uint8Array;
  /** A family name the font also answers to, besides its own. */
  family?: string;
  /**
   * Family names or patterns it also answers to, standing in for them: globs (`SF Pro*`, `*` and
   * `?`, case-insensitive) or regular expressions (`/^Helvetica( Neue)?$/i`).
   */
  match?: string | string[];
  weight?: number | string;
  /** `italic` or `oblique`; anything else is upright. */
  style?: string;
  /**
   * A folder with a `folioscope-fonts.json` manifest: its fonts, fetched when the design uses
   * them.
   */
  base?: string;
  /** A stylesheet whose `@font-face` rules give fonts, fetched when the design uses them. */
  css?: string;
}

/** A font as the bake takes it, from what the page says. */
function toDeclaration(font: FontRegistration | string, src?: string): FontDeclaration {
  const given = typeof font === "string" ? { family: font, src } : font;
  const url = (value: string) => new URL(value, document.baseURI).href;
  return {
    url: given.src && url(given.src),
    data: given.data && new Uint8Array(given.data),
    family: given.family,
    match: given.match === undefined ? undefined : [given.match].flat(),
    weight: given.weight === undefined ? undefined : Number(given.weight),
    italic: given.style === undefined ? undefined : /^(italic|oblique)/.test(given.style),
    base: given.base && url(given.base.endsWith("/") ? given.base : `${given.base}/`),
    css: given.css && url(given.css),
  };
}

/** The rules of a `match` attribute: one regular expression, or globs separated by commas. */
function rules(value: string): string[] {
  const trimmed = value.trim();
  if (/^\/.+\/[dgimsuvy]*$/.test(trimmed)) return [trimmed];
  return trimmed
    .split(",")
    .map((pattern) => pattern.trim())
    .filter(Boolean);
}

/**
 * Fonts shared by several players, in JavaScript: `player.fonts = new FolioscopeFontSet().add({
 * base: "/fonts/" })`. The same as a `<folioscope-fonts>` element; a player's own fonts come first.
 */
export class FolioscopeFontSet {
  readonly #fonts: FontDeclaration[] = [];
  readonly #listeners = new Set<() => void>();

  /** Adds a font (as `registerFont()` takes it); the players using the set bake again. */
  add(font: FontRegistration | string, src?: string): this {
    this.#fonts.push(toDeclaration(font, src));
    for (const listener of this.#listeners) listener();
    return this;
  }

  /** The fonts of the set, in the order they were added. */
  get declarations(): readonly FontDeclaration[] {
    return this.#fonts;
  }

  /** Calls `listener` when a font is added; returns what stops it. */
  watch(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/** A raw design file, played by the full player when no `.folio` sits next to it. */
const RAW = /\.(fig|sketch|xd|penpot)$/i;

/**
 * Whether `src` is a raw design file: by its extension, or a `blob:` URL (a file the visitor
 * dropped), whose format the bake reads from its contents.
 */
function isRaw(src: string): boolean {
  return RAW.test(src) || src.startsWith("blob:");
}

/** A source once fetched or baked, before it replaces the prototype on screen. */
interface Source {
  index: FolioIndex;
  /** URL of the `.folio` folder, ending with `/`; empty when the files are in `files`. */
  base: string;
  /** The folder's files by path, when the bake ran in the browser. */
  files?: Map<string, Uint8Array>;
}

// Keeps the module importable where `HTMLElement` is undefined: server-side rendering (the
// VitePress build) and Node (the Vite plugin).
const BaseElement: typeof HTMLElement =
  globalThis.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

const STYLE = `
:host { display: block; position: relative; contain: content; }
:host([hidden]) { display: none; }
.viewport { position: relative; width: 100%; overflow: hidden; aspect-ratio: var(--w) / var(--h); }
.stage { position: absolute; top: 0; left: 0; width: calc(var(--w) * 1px); height: calc(var(--h) * 1px); transform-origin: 0 0; transform: translate(var(--x, 0px), var(--y, 0px)) scale(var(--scale, 1)); }
:host(:fullscreen) { display: flex; flex-direction: column; background: #111; }
:host(:fullscreen) .viewport { flex: 1; min-height: 0; aspect-ratio: auto; }
.frame { position: absolute; inset: 0; overflow: hidden; background: transparent; }
.frame img, .poster { position: absolute; display: block; user-select: none; pointer-events: none; }
.poster { inset: 0; width: 100%; height: 100%; object-fit: contain; }
.overlay, .backdrop, .sheet { position: absolute; inset: 0; }
.scroll { position: absolute; inset: 0; overscroll-behavior: contain; scrollbar-width: none; }
.scroll::-webkit-scrollbar { display: none; }
.content { position: relative; }
.sheet { pointer-events: none; }
.sheet > .frame { pointer-events: auto; }
.component { position: absolute; }
.smart { position: absolute; inset: 0; overflow: hidden; }
.smart > * { position: absolute; display: block; transform-origin: 0 0; pointer-events: none; }
.hotspot { position: absolute; margin: 0; padding: 0; border: 0; background: none; cursor: pointer; }
.hotspot:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
:host([hotspots="always"]) .hotspot { background: rgb(37 99 235 / 0.15); box-shadow: inset 0 0 0 2px rgb(37 99 235 / 0.6); }
.viewport.flash .hotspot { animation: folioscope-flash 0.7s ease-out; }
@keyframes folioscope-flash { from { background: rgb(37 99 235 / 0.35); box-shadow: inset 0 0 0 2px rgb(37 99 235 / 0.8); } }
`;

/**
 * `<folioscope-player src="app.folio">`: plays a baked prototype, or a raw design file, which the
 * full player bakes in the browser first (loaded on demand).
 */
export class FolioscopePlayer extends BaseElement {
  static readonly observedAttributes: readonly string[] = [
    "src",
    "flow",
    "page",
    "controls",
    "fonts",
  ];
  // `poster`, `fit`, `preload` and `hotspots` are not observed: they are read each time they are
  // needed, so a change applies from the next frame shown, without a callback.

  private readonly root: ShadowRoot;
  private readonly viewport: HTMLElement;
  private readonly stage: HTMLElement;
  /** The state of the page being played; set once a document is loaded. */
  private runtime?: Runtime;
  private index?: FolioIndex;
  /** URL of the `.folio` folder, ending with `/`; empty when the files are in `blobs`. */
  private base = "";
  /** The `src` loaded or loading. */
  private loadedSrc?: string;
  /** Fonts given with `registerFont()`, after those declared in the page. */
  private readonly registered: FontDeclaration[] = [];
  /** A shared set given in JavaScript (`player.fonts = set`), and what stops watching it. */
  private fontSet?: FolioscopeFontSet;
  private unwatchFonts?: () => void;
  /** Watches the `<folioscope-font>` children, to bake again when fonts come or go. */
  private fontObserver?: MutationObserver;
  /** Set once the raw file's bake starts: before, a font declared in the page is just on time. */
  private baking = false;
  /** Files baked in the browser, as `blob:` URLs by path, when `src` is a raw design file. */
  private readonly blobs = new Map<string, string>();
  /** The density of the layers fetched: the smallest baked one that covers the screen's. */
  private density = 1;
  /** The element of the screen in the stage, below any overlay. */
  private shown?: HTMLElement;
  /** The frame `shown` draws, for smart animate. */
  private shownFrame?: FolioFrame;
  /** The "after delay" interactions of the frame on top, waiting to run. */
  private timers: ReturnType<typeof setTimeout>[] = [];
  /**
   * Counts the calls to `load()`. A load keeps the value it started with and gives up after an
   * `await` when the counter has moved on: `src` changed in the meantime.
   */
  private loading = 0;
  /** The page whose frames `preload="all"` has already fetched. */
  private preloadedPage?: FolioIndex["pages"][number];
  /** Counts the calls to `show()`, as `loading` does for `load()`: the latest navigation wins. */
  private showing = 0;
  private resize?: ResizeObserver;
  private readonly controlBar: Controls;
  /** The hovers and presses holding a frame, innermost last, with the hotspot that started each. */
  private holds: { kind: HoldKind; bounds: Rect }[] = [];
  private readonly releasePress = () => this.release((hold) => hold.kind === "press");

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${STYLE}${CONTROLS_STYLE}</style><div class="viewport" part="viewport"><div class="stage"></div></div>`;
    this.viewport = this.root.querySelector(".viewport")!;
    this.stage = this.root.querySelector(".stage")!;
    this.controlBar = new Controls({
      restart: () => this.restart(),
      back: () => this.back(),
      page: (i) =>
        this.setAttribute("page", String(this.index?.pages.indexOf(this.playablePages()[i]!) ?? 0)),
      flow: (i) => this.setAttribute("flow", String(i)),
      fullscreen: () => void this.requestFullscreen?.().catch(() => undefined),
    });
    this.controlBar.element.hidden = !this.hasAttribute("controls");
    this.root.append(this.controlBar.element);
    // `hotspots="on-miss"` (the default): a click beside every hotspot shows where they are.
    this.viewport.addEventListener("click", (event) => {
      const missed = !event
        .composedPath()
        .some((el) => el instanceof HTMLElement && el.classList.contains("hotspot"));
      if (missed && (this.getAttribute("hotspots") ?? "on-miss") === "on-miss") {
        this.viewport.classList.remove("flash");
        // Reading the layout between removing and adding the class makes the animation restart.
        this.viewport.getBoundingClientRect();
        this.viewport.classList.add("flash");
      }
    });
    this.viewport.addEventListener("animationend", () => this.viewport.classList.remove("flash"));
    this.addEventListener("fullscreenchange", () => this.fitStage());
    // A hover lasts while the pointer stays over the hotspot that started it.
    this.viewport.addEventListener("pointermove", (event) =>
      this.release((hold) => hold.kind === "hover" && !this.under(event, hold.bounds)),
    );
    this.viewport.addEventListener("pointerleave", () =>
      this.release((hold) => hold.kind === "hover"),
    );
    this.addEventListener("keydown", (event) => {
      const top = this.runtime?.top;
      const action = top && keyAction(top, event);
      if (action) {
        event.preventDefault();
        void this.show(this.runtime?.run(action));
      } else if (event.key === "Escape" && this.runtime?.canGoBack) {
        event.preventDefault();
        void this.show(this.runtime.back());
      }
    });
  }

  get src(): string {
    return this.getAttribute("src") ?? "";
  }

  set src(value: string) {
    this.setAttribute("src", value);
  }

  /** The frame on screen. */
  get frame(): FolioFrame | undefined {
    return this.runtime?.frame;
  }

  connectedCallback(): void {
    // A framework builds the element, sets its attributes, then inserts it: `controls` was not
    // there yet when the constructor ran, and `attributeChangedCallback` ignores changes while
    // the element is disconnected.
    this.controlBar.element.hidden = !this.hasAttribute("controls");
    this.fontObserver ??= new MutationObserver(() => this.fontsChanged());
    this.fontObserver.observe(this, { childList: true, attributes: true, subtree: true });
    // A press ends wherever the button is released, even outside the player.
    globalThis.addEventListener("pointerup", this.releasePress);
    globalThis.addEventListener("pointercancel", this.releasePress);
    this.resize = new ResizeObserver(() => this.fitStage());
    this.resize.observe(this.viewport);
    // A shared font set is not watched while the element is out of the page (see below).
    this.unwatchFonts ??= this.fontSet?.watch(() => this.fontsChanged());
    // Nothing to do when `src` is already loaded or loading; a `src` set while the element was
    // out of the page is loaded now.
    void this.load();
  }

  disconnectedCallback(): void {
    this.fontObserver?.disconnect();
    // A font set outlives the players that use it: left watched, it would keep this one alive.
    this.unwatchFonts?.();
    this.unwatchFonts = undefined;
    globalThis.removeEventListener("pointerup", this.releasePress);
    globalThis.removeEventListener("pointercancel", this.releasePress);
    this.resize?.disconnect();
    this.clearTimers();
  }

  attributeChangedCallback(name: string, previous: string | null, value: string | null): void {
    if (previous === value || !this.isConnected) return;
    if (name === "controls") this.controlBar.element.hidden = value === null;
    else if (name === "src") void this.load();
    else if (name === "fonts") this.fontsChanged();
    else if (this.index) {
      try {
        this.startPage();
      } catch (error) {
        // The page named has no frame to start on.
        this.emit("folioscope:error", { error });
      }
    }
  }

  /** Back to the start of the flow. */
  restart(): void {
    if (this.runtime) void this.show(this.runtime.restart());
  }

  /** Back to the previous screen, or closes the overlay opened last. */
  back(): void {
    if (this.runtime) void this.show(this.runtime.back());
  }

  /** Shows the frame with this id, of the current page. */
  goTo(frameId: string): void {
    if (this.runtime) void this.show(this.runtime.goTo(frameId));
  }

  /** Loads `src` and starts its first page; reports a failure as `folioscope:error`. */
  private async load(): Promise<void> {
    const src = this.src;
    // Upgrading an element already in the page calls both attributeChangedCallback and
    // connectedCallback, hence the check: one load per source.
    if (!src || src === this.loadedSrc) return;
    this.loadedSrc = src;
    const attempt = ++this.loading;
    this.showPoster();
    try {
      const source = isRaw(src) ? await this.loadRaw(src, attempt) : await this.loadFolio(src);
      // A newer `src` took over meanwhile: the prototype on screen stays as it is.
      if (!source || attempt !== this.loading) return;
      const { index } = source;
      if (index.folio > SUPPORTED_FOLIO || index.irVersion > SUPPORTED_IR) {
        throw new Error(
          `${src} was baked by a newer folioscope (folio v${index.folio}, IR v${index.irVersion})`,
        );
      }
      if (!index.pages.some((page) => page.frames.length > 0)) {
        throw new Error(`${src} has no screen to play`);
      }
      // Throws when the page or the flow the attributes name cannot start, before anything of
      // the prototype on screen is given up.
      const runtime = this.runtimeFor(index);
      // Only now does this source replace the one on screen: had it failed, the previous
      // prototype would still play, from its own files.
      this.forgetBlobs();
      this.base = source.base;
      for (const [path, bytes] of source.files ?? []) {
        const type = mediaTypeOfPath(path) ?? "application/octet-stream";
        this.blobs.set(
          path,
          URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type })),
        );
      }
      this.index = index;
      const dpr = globalThis.devicePixelRatio ?? 1;
      const densities = [...(index.densities ?? [])].sort((a, b) => a - b);
      this.density = densities.find((d) => d >= dpr) ?? densities.at(-1) ?? 1;
      this.startPage(runtime);
      this.emit("folioscope:load", {
        pages: index.pages.length,
        flows: index.pages.reduce((count, page) => count + page.flows.length, 0),
      });
    } catch (error) {
      // The failure of a source already replaced by another is nobody's concern any more.
      if (attempt !== this.loading) return;
      // The prototype on screen, if any, plays on: the poster shown for this load comes off it.
      if (this.shown) this.root.querySelector(".poster")?.remove();
      this.emit("folioscope:error", { error });
    }
  }

  /** A `.folio` folder (or its `index.json`). */
  private async loadFolio(src: string): Promise<Source> {
    const base = src.endsWith("index.json")
      ? src.slice(0, -"index.json".length)
      : src.endsWith("/")
        ? src
        : `${src}/`;
    // `fetchJson` retries on a network error or a 5xx response; a 404 fails at once.
    return { index: await fetchJson<FolioIndex>(`${base}index.json`), base };
  }

  /**
   * A raw design file: its baked `.folio` next to it when there is one (`app.fig` →
   * `app.folio/`), else baked here by the full player, loaded on demand.
   */
  private async loadRaw(src: string, attempt: number): Promise<Source | undefined> {
    // Only a file named by its extension can have a baked folder next to it: a dropped file
    // (`blob:`) cannot.
    const sibling = src.replace(RAW, ".folio/");
    const found = RAW.test(src)
      ? await fetch(`${sibling}index.json`).catch(() => undefined)
      : undefined;
    if (found?.ok) return { index: (await found.json()) as FolioIndex, base: sibling };
    // The fonts are `<folioscope-font>` children of the element: while the document is still
    // being parsed, the parser may not have reached them yet.
    if (document.readyState === "loading") {
      await new Promise((resolve) =>
        document.addEventListener("DOMContentLoaded", resolve, { once: true }),
      );
    }
    if (attempt !== this.loading) return undefined;
    this.baking = true;
    const { bakeInBrowser } = await import("./full/index.ts");
    const baked = await bakeInBrowser(new URL(src, document.baseURI).href, {
      density: (globalThis.devicePixelRatio ?? 1) > 1 ? 2 : 1,
      fonts: this.fontDeclarations(),
      onProgress: (stage) => this.emit("folioscope:progress", { stage }),
    });
    if (attempt !== this.loading) return undefined;
    for (const font of baked.missingFonts) this.emit("folioscope:font-missing", { font });
    const index = baked.files.get("index.json");
    if (!index) throw new Error(`${src}: the bake made no index.json`);
    return {
      index: JSON.parse(new TextDecoder().decode(index)) as FolioIndex,
      base: "",
      files: baked.files,
    };
  }

  /**
   * Gives the font for a raw design file's text: `registerFont({ src, family, match, weight,
   * style })`, `registerFont({ data, … })` for bytes already loaded, or `registerFont("Roboto",
   * "/fonts/Roboto.woff2")`. Same as a `<folioscope-font>` child. A raw file already baked is
   * baked again with it.
   */
  registerFont(font: FontRegistration | string, src?: string): void {
    this.registered.push(toDeclaration(font, src));
    this.fontsChanged();
  }

  /** A shared font set given in JavaScript; the player's own fonts come first. */
  get fonts(): FolioscopeFontSet | undefined {
    return this.fontSet;
  }

  set fonts(set: FolioscopeFontSet | string | undefined) {
    // A framework that finds a `fonts` property on the element assigns to it instead of setting
    // the attribute: a string is the id the `fonts` attribute takes.
    if (typeof set === "string") {
      this.setAttribute("fonts", set);
      return;
    }
    this.unwatchFonts?.();
    this.fontSet = set;
    this.unwatchFonts = this.isConnected ? set?.watch(() => this.fontsChanged()) : undefined;
    this.fontsChanged();
  }

  /** The fonts declared in the page (the `fonts` set, then the element's own), then registered. */
  private fontDeclarations(): FontDeclaration[] {
    const set = this.getAttribute("fonts");
    const shared = set ? document.getElementById(set) : null;
    const tags = [
      ...(shared?.querySelectorAll(":scope > folioscope-font") ?? []),
      ...this.querySelectorAll(":scope > folioscope-font"),
    ];
    const declared = tags.flatMap((tag): FontDeclaration[] => {
      const attribute = (name: string) => tag.getAttribute(name) ?? undefined;
      const [src, base, css] = [attribute("src"), attribute("base"), attribute("css")];
      if (!src && !base && !css) return [];
      const match = attribute("match");
      return [
        toDeclaration({
          src,
          base,
          css,
          family: attribute("family"),
          match: match === undefined ? undefined : rules(match),
          weight: attribute("weight"),
          style: attribute("style"),
        }),
      ];
    });
    return [...declared, ...this.registered, ...(this.fontSet?.declarations ?? [])];
  }

  /** Fonts came or went: a raw file already baked, or being baked, is baked again. */
  private fontsChanged(): void {
    if (!this.baking || !this.isConnected || !isRaw(this.src)) return;
    this.baking = false;
    this.loadedSrc = undefined;
    void this.load();
  }

  /** Releases the files of a previous in-browser bake. */
  private forgetBlobs(): void {
    for (const url of this.blobs.values()) URL.revokeObjectURL(url);
    this.blobs.clear();
  }

  /**
   * The runtime of the page and flow the attributes name, in `index`; none when the document has
   * no page with a screen. Throws when the page named has no frame to start on. Nothing of the
   * element changes: a document can be tried before it replaces the one on screen.
   */
  private runtimeFor(index: FolioIndex): Runtime | undefined {
    const pageAttr = this.getAttribute("page");
    const page =
      (pageAttr && /^\d+$/.test(pageAttr)
        ? index.pages[Number(pageAttr)]
        : index.pages.find((p) => p.name === pageAttr)) ??
      // Without a page named: the first one a designer made a prototype of, else the first one
      // with a screen. A file often starts with a page of notes or of components.
      index.pages.find((p) => p.flows.length > 0 && p.frames.length > 0) ??
      index.pages.find((p) => p.frames.length > 0);
    return page && new Runtime(page, this.getAttribute("flow") ?? undefined);
  }

  /**
   * Starts `runtime` from its first frame: the page and flow the attributes name. Called once a
   * document is loaded (`index` is set), then whenever `page` or `flow` changes.
   */
  private startPage(runtime = this.runtimeFor(this.index!)): void {
    if (!runtime) return;
    this.runtime = runtime;
    this.controlBar.load(this.index!, runtime.page, runtime.flow);
    this.showPoster(runtime.frame.placeholder);
    void this.show(runtime.restart());
  }

  /** Draws what the runtime answered to an action, with its transition; nothing for no step. */
  private async show(step: Step | undefined): Promise<void> {
    if (!step) return;
    // A newer navigation supersedes this one; the runtime already holds the latest state.
    const seq = ++this.showing;
    this.clearTimers();
    // Clicking during a transition jumps it to its end.
    for (const animation of this.stage.getAnimations({ subtree: true })) animation.finish();
    const hadFocus = this.root.activeElement !== null;
    const shown =
      step.layer === "overlay" && this.shown
        ? await this.showOverlay(step, seq)
        : await this.showScreen(step, seq);
    if (!shown || seq !== this.showing) return;
    // Focus would be lost with the outgoing screen: move it to the new one, announced by name.
    if (hadFocus) shown.focus({ preventScroll: true });
    this.controlBar.update(this.runtime?.canGoBack ?? false);
    const top = step.overlays.at(-1)?.frame ?? step.frame;
    this.emit("folioscope:navigate", { frame: top.id, name: top.name });
    this.schedule(top);
    this.preloadFrom(top);
  }

  /** Replaces the screen and its overlays; returns the frame on top. */
  private async showScreen(step: Step, seq: number): Promise<HTMLElement | undefined> {
    const { frame } = step;
    this.viewport.style.setProperty("--w", String(frame.bounds.width));
    this.viewport.style.setProperty("--h", String(frame.bounds.height));
    this.fitStage();
    const incoming = this.render(frame);
    const overlays = step.overlays.map((overlay) => this.renderOverlay(overlay, frame));
    await Promise.all([incoming, ...overlays].map(decoded));
    if (seq !== this.showing) return undefined;
    const outgoing = this.shown;
    this.shown = incoming;
    for (const el of this.stage.querySelectorAll(":scope > .overlay")) el.remove();
    this.stage.append(incoming, ...overlays);
    this.root.querySelector(".poster")?.remove();
    const before = this.shownFrame;
    this.shownFrame = frame;
    if (step.transition?.kind.type === "smartAnimate" && before?.parts && frame.parts) {
      await playSmart(this.stage, before.parts, frame.parts, step.transition, (layer) =>
        this.layerUrl(layer),
      );
    } else {
      await play(outgoing, incoming, step.transition, step.reverse ?? false);
    }
    if (seq !== this.showing) return undefined;
    for (const el of this.stage.querySelectorAll(":scope > .frame"))
      if (el !== incoming) el.remove();
    return overlays.at(-1)?.querySelector<HTMLElement>(".frame") ?? incoming;
  }

  /** Opens, closes or swaps the top overlay, the screen below staying; returns the frame on top. */
  private async showOverlay(step: Step, seq: number): Promise<HTMLElement | undefined> {
    const open = [...this.stage.querySelectorAll<HTMLElement>(":scope > .overlay")];
    const wanted = step.overlays;
    const below = Math.min(open.length, wanted.length) - (open.length === wanted.length ? 1 : 0);
    // Only the top overlay may differ; anything else redraws the whole screen.
    if (open.slice(0, below).some((el, i) => el.dataset.frame !== wanted[i]!.frame.id)) {
      return this.showScreen({ ...step, transition: undefined }, seq);
    }
    const closing = open.length > below ? open.at(-1) : undefined;
    const top = wanted.length > below ? wanted.at(-1)! : undefined;
    const opening = top && this.renderOverlay(top, step.frame);
    if (opening) {
      await decoded(opening);
      if (seq !== this.showing) return undefined;
      this.stage.append(opening);
    }
    const transition = top?.transition ?? step.transition;
    const swapped = closing && opening && this.overlayParts(closing, opening);
    if (transition?.kind.type === "smartAnimate" && swapped) {
      // A swap with smart animate: the parts of both overlays move from one to the other, while
      // both overlays' own frames are hidden. `swapped` is only set when both exist, and
      // `renderOverlay` always gives an overlay a `.sheet`.
      const sheet = opening!.querySelector<HTMLElement>(".sheet")!;
      sheet.style.visibility = "hidden";
      closing!.querySelector<HTMLElement>(".sheet")!.style.visibility = "hidden";
      await playSmart(this.stage, swapped[0], swapped[1], transition, (layer) =>
        this.layerUrl(layer),
      );
      sheet.style.visibility = "";
    } else if (transition) {
      await Promise.all([
        opening && playOverlay(opening, transition, false),
        closing && playOverlay(closing, transition, true),
      ]);
    }
    if (seq !== this.showing) return undefined;
    closing?.remove();
    const shown = this.stage.querySelectorAll<HTMLElement>(":scope > .overlay > .sheet > .frame");
    return shown[shown.length - 1] ?? this.shown;
  }

  /**
   * The smart-animate parts of a closing and an opening overlay, in the screen's coordinates;
   * `undefined` unless both overlays have parts.
   */
  private overlayParts(closing: HTMLElement, opening: HTMLElement): [Part[], Part[]] | undefined {
    const frames = this.runtime?.page.frames ?? [];
    const partsOf = (layer: HTMLElement) => {
      const frame = frames.find((f) => f.id === layer.dataset.frame);
      const el = layer.querySelector<HTMLElement>(".sheet > .frame");
      if (!frame?.parts || !el) return undefined;
      return shifted(frame.parts, {
        x: Number.parseFloat(el.style.left) || 0,
        y: Number.parseFloat(el.style.top) || 0,
      });
    };
    const from = partsOf(closing);
    const to = partsOf(opening);
    return from && to ? [from, to] : undefined;
  }

  /** A frame with its hotspots wired to the runtime; `at` places it in the screen's coordinates. */
  private render(frame: FolioFrame, at: Point = { x: 0, y: 0 }): HTMLElement {
    const el = renderFrame(frame, (layer) => this.layerUrl(layer), {
      action: (action, bounds) => {
        if (action.type === "scrollTo") return scrollFrame(el, action);
        const origin = { ...bounds, x: bounds.x + at.x, y: bounds.y + at.y };
        void this.show(this.runtime?.run(action, origin));
        if (action.type === "openUrl") {
          // `linkTarget` lets through web, e-mail and phone links only: a design file must not
          // run code in the page (`javascript:`, `data:`).
          const target = linkTarget(action.url, document.baseURI);
          if (target) window.open(target, action.newTab ? "_blank" : "_self", "noopener");
        }
      },
      hold: (action, kind, bounds) => this.hold(action, kind, bounds),
    });
    return el;
  }

  /** An overlay layer: a backdrop over the whole screen, and the overlay frame at its position. */
  private renderOverlay(overlay: OpenOverlay, screen: FolioFrame): HTMLElement {
    const settings = overlay.frame.overlay ?? { position: "center", closeOnClickOutside: false };
    const at = overlayPosition(settings.position, screen.bounds, overlay);
    const layer = document.createElement("div");
    layer.className = "overlay";
    layer.dataset.frame = overlay.frame.id;
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    backdrop.style.background = colour(settings.backdrop) ?? "";
    // The backdrop covers the whole screen, so the screen below does not react while an overlay
    // is open, whether or not a click on it closes the overlay.
    backdrop.addEventListener("click", () => {
      if (settings.closeOnClickOutside) void this.show(this.runtime?.close());
    });
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    const el = this.render(overlay.frame, at);
    Object.assign(el.style, {
      inset: "auto",
      left: `${at.x}px`,
      top: `${at.y}px`,
      width: `${overlay.frame.bounds.width}px`,
      height: `${overlay.frame.bounds.height}px`,
    });
    sheet.append(el);
    layer.append(backdrop, sheet);
    return layer;
  }

  /** Shows an action's frame while a hover or a press lasts; `bounds` is the hotspot's. */
  private hold(action: Action, kind: HoldKind, bounds: Rect): void {
    const step = this.runtime?.hold(action);
    if (!step) return;
    this.holds.push({ kind, bounds });
    void this.show(step);
  }

  /** Ends the innermost holds while `ends` says so, then shows the frame they return to. */
  private release(ends: (hold: { kind: HoldKind; bounds: Rect }) => boolean): void {
    const runtime = this.runtime;
    if (!runtime) return;
    // A navigation, back or restart drops every hold in the runtime: forget them here too.
    this.holds.length = Math.min(this.holds.length, runtime.holding);
    let step: Step | undefined;
    while (this.holds.length > 0 && ends(this.holds.at(-1)!)) {
      this.holds.pop();
      step = runtime.release() ?? step;
    }
    if (step) void this.show(step);
  }

  /** Whether a pointer event falls inside `bounds`, in the frame's coordinates. */
  private under(event: PointerEvent, bounds: Rect): boolean {
    const stage = this.stage.getBoundingClientRect();
    const scale = stage.width / (Number(this.viewport.style.getPropertyValue("--w")) || 1);
    const x = (event.clientX - stage.left) / scale;
    const y = (event.clientY - stage.top) / scale;
    return contains(bounds, { x, y });
  }

  /** "After delay" interactions start counting when the frame shows. */
  private schedule(frame: FolioFrame): void {
    for (const hotspot of frame.hotspots) {
      for (const { trigger, action } of hotspot.interactions) {
        if (trigger.type === "afterDelay") {
          this.timers.push(
            setTimeout(() => void this.show(this.runtime?.run(action)), trigger.delayMs),
          );
        }
      }
    }
  }

  /**
   * `preload`: `neighbors` (default) fetches the frames this one links to, `all` every frame of
   * the page once, `start` and `none` nothing beyond the frame on screen.
   */
  private preloadFrom(frame: FolioFrame): void {
    const strategy = this.getAttribute("preload") ?? "neighbors";
    const page = this.runtime?.page;
    if (!page || strategy === "none" || strategy === "start") return;
    let targets: FolioFrame[];
    if (strategy === "all") {
      if (this.preloadedPage === page) return;
      this.preloadedPage = page;
      targets = page.frames;
    } else {
      const frames = new Map(page.frames.map((f) => [f.id, f]));
      targets = frame.hotspots
        .flatMap((h) => h.interactions)
        .flatMap(({ action }) => ("to" in action ? [frames.get(action.to)] : []))
        .filter((f) => f !== undefined);
    }
    // Smart animate draws both frames' parts: fetch this one's, and the targets'.
    for (const target of [frame, ...targets]) {
      const parts = (target.parts ?? []).map((part) => part.layer);
      for (const layer of target === frame ? parts : [...target.layers, ...parts]) {
        new Image().src = this.layerUrl(layer);
      }
    }
  }

  /** The pages that have at least one frame: the ones the page picker lists. */
  private playablePages() {
    return this.index?.pages.filter((p) => p.frames.length > 0) ?? [];
  }

  /** The `poster` image, else the frame's baked placeholder, until the first frame is ready. */
  private showPoster(placeholder?: string): void {
    let poster = this.getAttribute("poster");
    if (!poster && placeholder) {
      try {
        poster = thumbHashToDataURL(Uint8Array.from(atob(placeholder), (c) => c.charCodeAt(0)));
      } catch {
        // Not a placeholder after all: the frame shows without one.
      }
    }
    if (!poster || this.root.querySelector(".poster")) return;
    const img = document.createElement("img");
    img.className = "poster";
    img.alt = "";
    img.src = poster;
    this.viewport.append(img);
  }

  /**
   * Scales the prototype to the element's width. In fullscreen, the screen's height bounds it too,
   * and the prototype is centered.
   */
  private fitStage(): void {
    const style = this.viewport.style;
    const width = Number(style.getPropertyValue("--w")) || 1;
    const height = Number(style.getPropertyValue("--h")) || 1;
    const { clientWidth, clientHeight } = this.viewport;
    let [scale, x, y] = [1, 0, 0];
    if ((this.getAttribute("fit") ?? "contain") !== "none") {
      if (document.fullscreenElement === this) {
        // As large as the screen allows, centred.
        const placed = fitContain({ width, height }, { width: clientWidth, height: clientHeight });
        [scale, x, y] = [placed.a, placed.e, placed.f];
      } else {
        scale = clientWidth / width;
      }
    }
    style.setProperty("--scale", String(scale || 1));
    style.setProperty("--x", `${x}px`);
    style.setProperty("--y", `${y}px`);
  }

  /** Where a layer's image is: a file of the `.folio` folder, or of the in-browser bake. */
  private layerUrl(layer: Layer): string {
    const path =
      layer.format === "svg"
        ? `layers/${layer.src}.svg`
        : `layers/${layer.src}@${this.density}x.${layer.format}`;
    return this.blobs.get(path) ?? `${this.base}${path}`;
  }

  private clearTimers(): void {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  /** Dispatches an event that bubbles and crosses shadow roots, so a page can listen anywhere. */
  private emit(type: string, detail: object): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }
}

/**
 * The modifier keys by key code (Shift, Control, Alt, and both Meta keys), each with the test
 * that tells whether it is held. A key trigger lists its modifiers among its `codes`, next to
 * the key itself.
 */
const MODIFIERS: Record<number, (event: KeyboardEvent) => boolean> = {
  16: (e) => e.shiftKey,
  17: (e) => e.ctrlKey,
  18: (e) => e.altKey,
  91: (e) => e.metaKey,
  93: (e) => e.metaKey,
};

/** The action of the frame's key trigger the key press matches, if any. */
function keyAction(frame: FolioFrame, event: KeyboardEvent): Action | undefined {
  for (const hotspot of frame.hotspots) {
    for (const { trigger, action } of hotspot.interactions) {
      if (trigger.type !== "key") continue;
      const codes = trigger.codes ?? [];
      if (codes.length === 0) return action;
      const keys = codes.filter((c) => !(c in MODIFIERS));
      const held = codes.filter((c) => c in MODIFIERS);
      // oxlint-disable-next-line typescript/no-deprecated -- the file stores key codes
      if (keys.includes(event.keyCode) && held.every((c) => MODIFIERS[c]!(event))) return action;
    }
  }
  return undefined;
}

/** Top-left corner of an overlay in the screen's coordinates. */
function overlayPosition(
  position: OverlaySettings["position"],
  screen: Rect,
  overlay: OpenOverlay,
): Point {
  const { width, height } = overlay.frame.bounds;
  if (position === "manual") {
    const origin = overlay.origin ?? { x: 0, y: 0 };
    return { x: origin.x + (overlay.offset?.x ?? 0), y: origin.y + (overlay.offset?.y ?? 0) };
  }
  const x = position.endsWith("Left")
    ? 0
    : position.endsWith("Right")
      ? screen.width - width
      : (screen.width - width) / 2;
  const y = position.startsWith("top")
    ? 0
    : position.startsWith("bottom")
      ? screen.height - height
      : (screen.height - height) / 2;
  return { x, y };
}
