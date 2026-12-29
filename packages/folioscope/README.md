# folioscope

**Flip through your prototypes.** `<folioscope-player>` plays the interactive prototype of a
`.fig`, `.sketch`, `.xd` or `.penpot` file in the browser, with no account and no design tool:
screens, clicks, hovers, overlays, scrolling, transitions. Not a viewer for the design file: a
player for its clickable prototype.

> What plays for each format: see the [roadmap](https://folioscope.baxyz.dev/roadmap).

## Bake at build time, with Vite

```ts
// vite.config.ts
import { folioscope } from "folioscope/vite";

export default { plugins: [folioscope({ include: "designs/*.{fig,sketch}", fonts: "fonts" })] };
```

`fonts` takes paths, folders and globs. To say more about some fonts than their files do, give an
object: `fonts: { src: "fonts/Inter.ttf", match: ["SF Pro*", "Helvetica"], weight: 400 }`
(`family`, `match`, `weight`, `italic`).

`designs/app.fig` is served as `/folio/app.folio/`: layered images (lossless WebP, or AVIF for
photos), a description of the screens and links, and a poster. The bake runs as WebAssembly, so
nothing else is installed, and is cached between builds.

## Play

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/folioscope@1/dist/index.mjs"></script>
<link rel="preload" href="/folio/app.folio/index.json" as="fetch" crossorigin />

<folioscope-player src="/folio/app.folio" poster="/folio/app.folio/poster.webp" controls>
</folioscope-player>
```

`src` may also be the design file itself (`/designs/app.fig`): the player plays `app.folio/` when
it sits next to it, and otherwise bakes the file in the browser, in a worker (about 2 MB of
WebAssembly, loaded only then), and caches the result.

Or `import "folioscope";` from a bundled app. The player is a vanilla custom element, under 15 KB
of JS gzipped, with no WebAssembly and no fonts.

Attributes: `src`, `poster`, `preload`, `flow`, `page`, `fit`, `hotspots`, `controls`, `fonts`.
Methods: `restart()`, `back()`, `goTo(frameId)`, `registerFont()`. Events: `folioscope:load`,
`folioscope:navigate`, `folioscope:error`, `folioscope:progress`, `folioscope:font-missing`.
Details in the [API reference](https://folioscope.baxyz.dev/guide/api).

A design file is played as data: its links open web, e-mail and phone addresses only, and
nothing of it runs in your page.

## On JSR

`@baxyz/folioscope` on [JSR](https://jsr.io) is the player only: it plays a baked `.folio` folder
(`<folioscope-player src="/app.folio">`). The Vite plugin (`folioscope/vite`) and the full player,
which bakes a raw `.fig`, `.sketch`, `.xd` or `.penpot` file in the browser, are in the npm package, with
the WebAssembly they need. JSR packages cannot augment global types, so the tag has no
`HTMLElementTagNameMap` typing there.

## License

[AGPL-3.0-or-later](https://github.com/baxyz/folioscope/blob/main/LICENSE). The design files you
play remain yours; the license covers the player, not your mockups. What that means for your site,
commercial or not: [Licence](https://folioscope.baxyz.dev/license).

Folioscope is an independent project, not affiliated with, endorsed by or sponsored by Figma,
Sketch, Adobe or Penpot. Their names are used only to describe file compatibility.
