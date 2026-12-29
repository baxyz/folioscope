// SPDX-License-Identifier: AGPL-3.0-or-later
// `folioscope/vite`: bakes design files into `.folio` folders with the WebAssembly bake (wasm/),
// emits them as assets in a build, and serves them from memory in dev.
//
// The plugin runs in the Vite of whoever installs it, not in this repository's Vite+, so its types
// come from "vite".
// oxlint-disable-next-line vite-plus/prefer-vite-plus-imports
import type { Plugin, ResolvedConfig } from "vite";
import { mediaTypeOfPath } from "helpers4/binary";
import { createHash } from "node:crypto";
import {
  existsSync,
  globSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";

export interface FolioscopeOptions {
  /**
   * Design files to bake, as globs relative to the Vite root. Each one is served as
   * `/<base>/<file name>.folio/`. Defaults to `**\/*.{fig,sketch,xd,penpot}` outside
   * `node_modules`.
   */
  include?: string | string[];
  /** URL folder the baked prototypes are served from. Defaults to `folio`. */
  base?: string;
  /** Where baked files are cached, by hash of their source. Defaults to Vite's cache folder. */
  cacheDir?: string;
  /**
   * Encode large, photo-like screens as AVIF when it beats lossless WebP: much lighter, slower
   * to bake, lossy. Defaults to `true`.
   */
  avif?: boolean;
  /**
   * Serve a flat screen (no image, no blur or shadow) as its SVG when it is lighter than its
   * images: sharp at any zoom. Defaults to `true`.
   */
  svg?: boolean;
  /**
   * The most states drawn per interactive component; the others cannot be reached, and the build
   * warns. Defaults to `16`.
   */
  maxStates?: number;
  /**
   * Fonts for text the design file stores no glyphs for: font files, folders of them, or globs,
   * relative to the Vite root (TTF, OTF, TTC, WOFF, WOFF2). A `.fig` file rarely needs any: it
   * stores the outlines of its text. An object gives the fonts it names a family, a weight or a
   * style other than the ones their files declare.
   */
  fonts?: FontSource | FontSource[];
}

/** Font files: a path or glob, or an object that also says which families they stand for. */
export type FontSource =
  | string
  | {
      /** Font files, folders of them, or globs, relative to the Vite root. */
      src: string | string[];
      /** A family name these fonts also answer to, besides their own. */
      family?: string;
      /** Family names or patterns (`SF Pro*`, `/^Helvetica/i`) they substitute for. */
      match?: string | string[];
      /** The weight they are, instead of the one in the files. */
      weight?: number;
      /** Whether they are italic, instead of what the files say. */
      italic?: boolean;
    };

/** The fonts the bake is given: their bytes by name, and what the options say about each. */
interface Fonts {
  files: Map<string, Uint8Array>;
  /** The `hints` argument of the WebAssembly bake: a JSON array, or nothing. */
  hints?: string;
}

/** Files of one `.folio` folder, by path inside it (`index.json`, `layers/…`). */
type Folio = Map<string, Uint8Array>;

/** The WebAssembly bake's entry point, as wasm-bindgen exports it (crates/folioscope-wasm). */
interface Wasm {
  bake(
    input: Uint8Array,
    avif: boolean,
    fonts: Map<string, Uint8Array>,
    densities?: Uint8Array,
    hints?: string,
    svg?: boolean,
    maxStates?: number,
  ): { files: Map<string, Uint8Array>; missingFonts: string[]; cappedComponents: string[] };
}

/**
 * Part of every cache key. Raise it when the bake's output changes for the same input, so folders
 * cached by an earlier version are not read back.
 */
const CACHE_VERSION = "7";

const FONT_FILE = /\.(ttf|otf|ttc|woff2?)$/i;

const DESIGN_FILE = /\.(fig|sketch|xd|penpot)$/i;

/**
 * Bakes design files into `.folio` folders while the site builds, and serves them in dev
 * (docs/architecture.md: the bake runs as WebAssembly, so no Rust is needed).
 *
 * ```ts
 * import { folioscope } from "folioscope/vite";
 * export default { plugins: [folioscope({ include: "designs/*.fig" })] };
 * ```
 * then `<folioscope-player src="/folio/app.folio">` for `designs/app.fig`.
 */
export function folioscope(options: FolioscopeOptions = {}): Plugin {
  const base = (options.base ?? "folio").replace(/^\/+|\/+$/g, "");
  const include = [options.include ?? "**/*.{fig,sketch,xd,penpot}"].flat();
  let config: ResolvedConfig;
  let cacheDir: string;
  /** The bakes started in this process, by design file path; a file that changes is removed. */
  const baked = new Map<string, Promise<Folio>>();

  /** Design files by the name they are served under (`app` for `designs/app.fig`). */
  const designs = (): Map<string, string> => {
    const found = new Map<string, string>();
    for (const file of globSync(include, {
      cwd: config.root,
      exclude: (f) => f.includes("node_modules"),
    })) {
      const path = resolve(config.root, file);
      const name = basename(file, extname(file));
      const other = found.get(name);
      if (other && other !== path) {
        throw new Error(
          `folioscope: ${relative(config.root, other)} and ${file} would both be served as ${name}.folio`,
        );
      }
      found.set(name, path);
    }
    return found;
  };

  let fonts: Fonts | undefined;
  /** The `fonts` option's files, by path from the root, read once. */
  const loadFonts = (): Fonts => {
    if (fonts) return fonts;
    const files = new Map<string, Uint8Array>();
    const hints: Record<string, unknown>[] = [];
    for (const source of [options.fonts ?? []].flat()) {
      const { src, family, match, weight, italic } =
        typeof source === "string" ? ({ src: source } as Exclude<FontSource, string>) : source;
      for (const pattern of [src].flat()) {
        for (const entry of globSync(pattern, { cwd: config.root }).toSorted()) {
          const path = resolve(config.root, entry);
          const found = statSync(path).isDirectory()
            ? readdirSync(path, { recursive: true, encoding: "utf8" })
                .toSorted()
                .map((f) => join(path, f))
            : [path];
          for (const file of found) {
            if (!FONT_FILE.test(file)) continue;
            const name = relative(config.root, file);
            files.set(name, readFileSync(file));
            if (
              family !== undefined ||
              match !== undefined ||
              weight !== undefined ||
              italic !== undefined
            ) {
              hints.push({ name, family, match: match && [match].flat(), weight, italic });
            }
          }
        }
      }
    }
    return (fonts = { files, hints: hints.length ? JSON.stringify(hints) : undefined });
  };

  /** Bakes a design file once per process, logging what the bake could not do as warnings. */
  const bake = (path: string): Promise<Folio> => {
    let folio = baked.get(path);
    if (!folio) {
      const file = relative(config.root, path);
      folio = bakeCached(
        path,
        cacheDir,
        {
          avif: options.avif ?? true,
          svg: options.svg ?? true,
          maxStates: options.maxStates,
        },
        loadFonts(),
        {
          font: (font) =>
            config.logger.warn(
              `folioscope: ${file}: no font for ${font}; its text is left out or keeps another style (fonts option)`,
            ),
          capped: (component) =>
            config.logger.warn(
              `folioscope: ${file}: component ${component}; the others cannot be reached (maxStates option)`,
            ),
        },
      );
      baked.set(path, folio);
    }
    return folio;
  };

  return {
    name: "folioscope",

    configResolved(resolved) {
      config = resolved;
      cacheDir = options.cacheDir
        ? resolve(config.root, options.cacheDir)
        : join(config.cacheDir, "folioscope");
    },

    async buildStart() {
      if (config.command !== "build") return;
      for (const [name, path] of designs()) {
        this.addWatchFile(path);
        for (const [file, source] of await bake(path)) {
          this.emitFile({ type: "asset", fileName: `${base}/${name}.folio/${file}`, source });
        }
      }
    },

    // `vite build --watch`: a design file that changed is baked again by the next `buildStart`.
    // In dev, the server's own watcher does it, below.
    watchChange(id) {
      if (config.command === "build") baked.delete(resolve(id));
    },

    configureServer(server) {
      // Looking for the design files walks the whole root: done once, then again only when a
      // design file comes or goes.
      let found: Map<string, string> | undefined;
      const current = () => {
        if (!found) {
          found = designs();
          // The files the globs reach outside the root are not watched by Vite itself.
          server.watcher.add([...found.values()]);
        }
        return found;
      };
      current();
      // An editor may save a file by replacing it: an "unlink" and an "add", not a "change".
      const changed = (path: string) => {
        if (DESIGN_FILE.test(path)) found = undefined;
        if (baked.delete(resolve(path))) server.ws.send({ type: "full-reload" });
      };
      for (const event of ["add", "change", "unlink"] as const) server.watcher.on(event, changed);
      // Where a build puts the prototypes: under Vite's `base` when the site is not served from
      // the root of its domain. This middleware runs before the one of Vite that takes `base`
      // off the address.
      const prefix = `${config.base.startsWith("/") ? config.base : "/"}${base}/`;
      server.middlewares.use((req, res, next) => {
        let url: string;
        try {
          url = decodeURIComponent(req.url ?? "");
        } catch {
          // Not an address this plugin serves; Vite answers it.
          return next();
        }
        const match = url.startsWith(prefix)
          ? /^([^?#]+?)\.folio\/([^?#]+)/.exec(url.slice(prefix.length))
          : null;
        if (!match) return next();
        // Under the prototypes' folder, a miss is a 404, not Vite's index.html fallback.
        const notFound = () => {
          res.statusCode = 404;
          res.end();
        };
        let path = current().get(match[1]!);
        if (!path) {
          // Looked for once more before a 404: a design file outside the root is only watched
          // once it has been found, so nothing told of one that was added there.
          found = undefined;
          path = current().get(match[1]!);
        }
        if (!path) return notFound();
        bake(path).then(
          (folio) => {
            const body = folio.get(match[2]!);
            if (!body) return notFound();
            res.setHeader("content-type", mediaTypeOfPath(match[2]!) ?? "application/octet-stream");
            res.end(body);
          },
          (error: unknown) => next(error),
        );
      });
    },
  };
}

/** Bakes `path`, or reads the result of an earlier bake of the same bytes from `cacheDir`. */
async function bakeCached(
  path: string,
  cacheDir: string,
  bake: { avif: boolean; svg: boolean; maxStates?: number },
  fonts: Fonts,
  warn: { font: (font: string) => void; capped: (component: string) => void },
): Promise<Folio> {
  const source = readFileSync(path);
  const hash = createHash("sha256")
    .update(`${CACHE_VERSION}:${bake.avif}:${bake.svg}:${bake.maxStates ?? ""}`)
    .update(source);
  for (const [name, bytes] of fonts.files) hash.update(name).update(bytes);
  hash.update(fonts.hints ?? "");
  const key = hash.digest("hex").slice(0, 32);
  const dir = join(cacheDir, key);
  if (existsSync(join(dir, "index.json"))) return readFolder(dir);

  const {
    files: folio,
    missingFonts,
    cappedComponents,
  } = (await loadWasm()).bake(
    source,
    bake.avif,
    fonts.files,
    undefined,
    fonts.hints,
    bake.svg,
    bake.maxStates,
  );
  missingFonts.forEach(warn.font);
  cappedComponents.forEach(warn.capped);
  // Written aside, then moved into place in one step: a build that is stopped half-way, or two
  // builds at once, never leave a folder with an `index.json` and some of its layers missing.
  const partial = `${dir}.${process.pid}.tmp`;
  rmSync(partial, { recursive: true, force: true });
  for (const [file, bytes] of folio) {
    mkdirSync(dirname(join(partial, file)), { recursive: true });
    writeFileSync(join(partial, file), bytes);
  }
  try {
    renameSync(partial, dir);
  } catch {
    // Another build cached the same bake meanwhile.
    rmSync(partial, { recursive: true, force: true });
  }
  return folio;
}

/** The files of a cached `.folio` folder, by path with forward slashes. */
function readFolder(dir: string): Folio {
  const folio: Folio = new Map();
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) {
      const path = join(file.parentPath, file.name);
      folio.set(relative(dir, path).split("\\").join("/"), readFileSync(path));
    }
  }
  return folio;
}

let wasm: Promise<Wasm> | undefined;

/** Loads the WebAssembly bake once, on the first design that is not cached. */
function loadWasm(): Promise<Wasm> {
  wasm ??= (async () => {
    // Same relative path from src/vite/ and from dist/vite/: the package's wasm/ folder.
    const glue = new URL("../../wasm/folioscope_wasm.js", import.meta.url);
    const binary = new URL("../../wasm/folioscope_wasm_bg.wasm", import.meta.url);
    if (!existsSync(binary)) {
      throw new Error(
        "folioscope/vite: the WebAssembly bake is missing; in the folioscope repository, run `pnpm --filter folioscope build:wasm`",
      );
    }
    const module = (await import(glue.href)) as Wasm & {
      initSync(init: { module: Uint8Array }): unknown;
    };
    module.initSync({ module: readFileSync(binary) });
    return module;
  })();
  return wasm;
}
