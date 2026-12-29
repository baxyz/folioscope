// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from "vitepress";

const SITE = "https://folioscope.baxyz.dev";

export default defineConfig({
  lang: "en",
  title: "Folioscope",
  description:
    "Flip through your prototypes: a web component that plays interactive .fig, .sketch, .xd and .penpot prototypes.",
  cleanUrls: true,
  lastUpdated: false,
  sitemap: { hostname: SITE },
  head: [
    ["link", { rel: "icon", href: "/logo.svg", type: "image/svg+xml" }],
    ["link", { rel: "icon", href: "/icon-192.png", type: "image/png", sizes: "192x192" }],
    ["link", { rel: "apple-touch-icon", href: "/apple-touch-icon.png" }],
    ["meta", { name: "theme-color", content: "#3451b2" }],
  ],
  // What a link to a page shows when it is shared. The picture: scripts/social-image.ts.
  transformHead({ page, title, description }) {
    if (page === "404.md") return [];
    const url = `${SITE}/${page.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "")}`;
    return [
      ["link", { rel: "canonical", href: url }],
      ["meta", { property: "og:type", content: "website" }],
      ["meta", { property: "og:site_name", content: "Folioscope" }],
      ["meta", { property: "og:url", content: url }],
      ["meta", { property: "og:title", content: title }],
      ["meta", { property: "og:description", content: description }],
      ["meta", { property: "og:image", content: `${SITE}/og.png` }],
      ["meta", { property: "og:image:width", content: "1200" }],
      ["meta", { property: "og:image:height", content: "630" }],
      ["meta", { property: "og:image:alt", content: "Folioscope: flip through your prototypes" }],
      ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ];
  },
  // The build output is not a source: watching it only spends file watchers.
  vite: { server: { watch: { ignored: ["**/.vitepress/dist/**"] } } },
  vue: {
    template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("folioscope-") } },
  },
  themeConfig: {
    logo: "/logo.svg",
    nav: [
      {
        text: "Guide",
        link: "/guide/getting-started",
        activeMatch: "^/guide/(getting-started|folio|design-files)",
      },
      { text: "Player", link: "/guide/player", activeMatch: "^/guide/(player|raw-files|fonts)" },
      { text: "Bake", link: "/guide/vite", activeMatch: "^/guide/(vite|cli)" },
      { text: "API", link: "/guide/api" },
      { text: "Demos", link: "/demos" },
      { text: "Playground", link: "/playground" },
      {
        text: "Project",
        items: [
          { text: "Compatibility", link: "/compatibility" },
          { text: "Roadmap", link: "/roadmap" },
          { text: "Comparison", link: "/comparison" },
          { text: "Licence", link: "/license" },
          { text: "About", link: "/about" },
        ],
      },
    ],
    // One sidebar for the docs, in four parts: the guides, using the player, baking, the reference.
    sidebar: {
      "/guide/": [
        {
          text: "Guide",
          items: [
            { text: "Getting started", link: "/guide/getting-started" },
            { text: "The .folio format", link: "/guide/folio" },
            { text: "Your design file", link: "/guide/design-files" },
          ],
        },
        {
          text: "Player",
          items: [
            { text: "Embed the player", link: "/guide/player" },
            { text: "Play a design file", link: "/guide/raw-files" },
            { text: "Fonts", link: "/guide/fonts" },
          ],
        },
        {
          text: "Bake",
          items: [
            { text: "With Vite", link: "/guide/vite" },
            { text: "With the CLI", link: "/guide/cli" },
          ],
        },
        { text: "Reference", items: [{ text: "API", link: "/guide/api" }] },
      ],
    },
    socialLinks: [{ icon: "github", link: "https://github.com/baxyz/folioscope" }],
    footer: {
      message:
        'Free software, <a href="/license">AGPL-3.0-or-later</a>. Not affiliated with Figma, Sketch, Adobe or Penpot; their names only describe file compatibility.',
    },
  },
});
