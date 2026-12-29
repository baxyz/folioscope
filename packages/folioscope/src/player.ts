// SPDX-License-Identifier: AGPL-3.0-or-later
// The public module of the player: the element, its font set, the runtime and the types of a
// `.folio`. Importing it registers `<folioscope-player>`, which is why package.json lists it in
// `sideEffects`.
import { FolioscopePlayer, TAG_NAME } from "./element.ts";

export { FolioscopePlayer, TAG_NAME };
export { FolioscopeFontSet, type FontRegistration } from "./element.ts";
export { Runtime, type Step } from "./runtime.ts";
export type * from "./folio.ts";

if (typeof customElements !== "undefined" && !customElements.get(TAG_NAME)) {
  customElements.define(TAG_NAME, FolioscopePlayer);
}
