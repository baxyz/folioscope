---
title: Licence
description: "What the AGPL means when you put Folioscope on a site: your designs and your pages stay yours, commercial use included."
---

# Licence

Folioscope is free software, under the
[GNU Affero General Public License, version 3 or later](https://www.gnu.org/licenses/agpl-3.0.html)
(AGPL-3.0-or-later). In short:

- **Use it anywhere, for free**: a portfolio, a client's site, a company's product page.
- **Your work stays yours**: your design files, the `.folio` you bake from them, and the pages you
  put them on.
- **If you change Folioscope** and put your version online or pass it on, publish your changes
  under the same licence.

## What it means for you

| What you do                                                                     | What it asks of you                                                                                                                                       |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Load the player from a CDN and put `<folioscope-player>` on your page           | Nothing. The player is a program of its own; your page only uses it.                                                                                      |
| Serve the published player from your own site, unchanged                        | Keep the notice at the top of its files: it names the licence and says where the source is.                                                               |
| Bake with the command line or the Vite plugin                                   | Nothing. A `.folio` is made of your design, and is yours.                                                                                                 |
| Import the player into your app's own JavaScript bundle (`import "folioscope"`) | The bundle then contains Folioscope: publish it under terms compatible with the AGPL, with its source. If you cannot, load the player as a separate file. |
| Change the player, the bake or the command line, and publish the result         | Publish your version's source, under the AGPL.                                                                                                            |
| Run a changed version as a service for others                                   | Offer its source to the people who use the service.                                                                                                       |
| Use or change it for yourself                                                   | Nothing.                                                                                                                                                  |

Commercial or not makes no difference.

## Keep your own code out of it

If your site or app is not open source, use the player as a file of its own rather than in your
bundle. From a CDN:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/folioscope@1/dist/index.mjs"></script>
```

Or from your own server: copy the `dist/` and `wasm/` folders of the
[npm package](https://www.npmjs.com/package/folioscope) as they are, and point the same tag at
`dist/index.mjs`.

## What is not under this licence

- **Your design files**, and what is baked from them.
- **The CO₂ dashboard** this site plays as an example: it is its author's, all rights reserved.
- **The libraries Folioscope uses** keep their own licences, listed in `THIRD-PARTY-LICENSES.md` in
  the npm package and credited in
  [NOTICE](https://github.com/baxyz/folioscope/blob/main/NOTICE).

## Full text

The licence itself is in [LICENSE](https://github.com/baxyz/folioscope/blob/main/LICENSE). This
page is a summary of it: it does not replace it, and is not legal advice.
