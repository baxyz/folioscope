<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  Drop a design file to play it. The file never leaves the visitor's browser: the player bakes it
  there (WebAssembly, in a worker) and keeps the result in the browser's cache.
-->
<template>
  <div class="playground">
    <label
      class="drop"
      :class="{ over }"
      @dragover.prevent="over = true"
      @dragleave="over = false"
      @drop.prevent="drop"
    >
      <input type="file" accept=".fig,.sketch,.xd,.penpot" @change="pick" />
      <span v-if="!name"
        >Drop a <code>.fig</code>, <code>.sketch</code>, <code>.xd</code> or
        <code>.penpot</code> file here, or choose one.</span
      >
      <span v-else>{{ name }}: {{ stage }}</span>
    </label>
    <p class="sample">
      No file at hand?
      <button type="button" @click="sample">Play an example <code>.fig</code></button>
    </p>
    <label class="fonts">
      Fonts for its text (optional):
      <input type="file" accept=".ttf,.otf,.ttc,.woff,.woff2" multiple @change="fonts" />
    </label>
    <p v-if="missing.length" class="missing">
      Missing fonts: {{ missing.join(", ") }}. Give them above; the file is baked again.
    </p>
    <p v-if="still" class="still">
      This file has no prototype: no flow starts anywhere, so its first screen shows and nothing is
      clickable. <a href="/guide/design-files">What makes a flow, by design tool</a>.
    </p>
    <p v-if="error" class="error">{{ error }}</p>
    <folioscope-player v-if="src" ref="player" :src="src" controls>
      <folioscope-font v-if="exampleFont" :src="exampleFont"></folioscope-font>
    </folioscope-player>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import exampleUrl from "../../../../fixtures/figma/smart-animate.fig?url";
import interUrl from "../../../../fixtures/fonts/Inter-Latin.woff?url";

const src = ref("");
const name = ref("");
const stage = ref("");
const over = ref(false);
const error = ref("");
const missing = ref<string[]>([]);
/** The file played has screens but no flow. */
const still = ref(false);
/**
 * The font the example needs. The example is a generated fixture (tools/fixtures), which does not
 * store the outlines of its text as a file saved by Figma does, so its font is given with it.
 */
const exampleFont = ref("");
const player = ref<HTMLElement & { registerFont(font: object): void }>();

/** Plays `file` through a `blob:` URL, which the player bakes in the browser. */
function load(file: File | undefined, font = "") {
  if (!file) return;
  exampleFont.value = font;
  if (src.value) URL.revokeObjectURL(src.value);
  name.value = file.name;
  stage.value = "reading";
  error.value = "";
  missing.value = [];
  still.value = false;
  src.value = URL.createObjectURL(file);
}

const pick = (event: Event) => load((event.target as HTMLInputElement).files?.[0]);
const drop = (event: DragEvent) => {
  over.value = false;
  load(event.dataTransfer?.files[0]);
};

/** The home page's prototype, as the design file it was baked from. */
async function sample() {
  const response = await fetch(exampleUrl);
  load(new File([await response.blob()], "trips.fig"), interUrl);
}

/** Gives the fonts picked to the player, which bakes the file again with them. */
async function fonts(event: Event) {
  for (const file of (event.target as HTMLInputElement).files ?? []) {
    player.value?.registerFont({ data: new Uint8Array(await file.arrayBuffer()) });
  }
  missing.value = [];
}

// The player exists once a file is picked (`v-if="src"`): its events drive the status line.
watch(player, async (el) => {
  await nextTick();
  if (!el) return;
  el.addEventListener("folioscope:progress", (e) => {
    stage.value =
      { download: "reading", fonts: "fonts", cache: "from the cache", bake: "baking" }[
        (e as CustomEvent<{ stage: string }>).detail.stage
      ] ?? stage.value;
  });
  el.addEventListener("folioscope:load", (e) => {
    still.value = (e as CustomEvent<{ flows: number }>).detail.flows === 0;
    stage.value = still.value ? "no prototype" : "playing";
  });
  el.addEventListener("folioscope:font-missing", (e) => {
    const font = (e as CustomEvent<{ font: string }>).detail.font;
    if (!missing.value.includes(font)) missing.value.push(font);
  });
  el.addEventListener("folioscope:error", (e) => {
    stage.value = "not played";
    error.value = String((e as CustomEvent<{ error: unknown }>).detail.error);
  });
});
</script>

<style scoped>
.drop {
  display: block;
  padding: 32px 16px;
  border: 2px dashed var(--vp-c-divider);
  border-radius: 12px;
  text-align: center;
  cursor: pointer;
}
.drop.over {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-bg-soft);
}
.drop input {
  display: none;
}
.fonts {
  display: block;
  margin: 12px 0;
  font-size: 14px;
}
.sample {
  margin: 12px 0;
  font-size: 14px;
}
.sample button {
  color: var(--vp-c-brand-1);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.still,
.missing {
  color: var(--vp-c-warning-1);
}
.error {
  color: var(--vp-c-danger-1);
}
folioscope-player {
  display: block;
  max-width: 420px;
  margin: 16px auto;
}
</style>
