// SPDX-License-Identifier: AGPL-3.0-or-later
// Lets the type checker resolve the imports of `.vue` files in theme/index.ts.
declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>;
  export default component;
}
