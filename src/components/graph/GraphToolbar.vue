<script setup lang="ts">
import { QBtn } from "quasar";
import type { LayoutName } from "../../graph/canvas";
defineProps<{ dimension: "2D" | "3D" }>();
const layoutName = defineModel<LayoutName>("layoutName", { required: true });
const focusGraph = defineModel<boolean>("focusGraph", { required: true });
const emit = defineEmits<{ zoom: [factor: number]; fit: []; layout: [] }>();
function zoom(factor: number) {
  emit("zoom", factor);
}
function fit() {
  emit("fit");
}
function layout() {
  emit("layout");
}
</script>
<template>
  <div class="cn-tools">
    <select
      v-if="dimension === '2D'"
      aria-label="Graph layout"
      v-model="layoutName"
      @change="layout"
    >
      <option value="auto">Auto layout</option>
      <option value="cose">Force</option>
      <option value="breadthfirst">Hierarchy</option>
      <option value="circle">Circle</option>
      <option value="grid">Grid</option>
    </select>
    <q-btn
      v-for="tool in [
        { icon: 'add', label: 'Zoom in', action: () => zoom(1.3) },
        {
          icon: 'remove',
          label: 'Zoom out',
          action: () => zoom(1 / 1.3),
        },
        { icon: 'fit_screen', label: 'Fit graph', action: fit },
        { icon: 'device_hub', label: 'Rearrange', action: layout },
        {
          icon: focusGraph ? 'fullscreen_exit' : 'fullscreen',
          label: focusGraph ? 'Show panels' : 'Focus graph',
          action: () => (focusGraph = !focusGraph),
        },
      ]"
      :key="tool.icon"
      flat
      dense
      :icon="tool.icon"
      :aria-label="tool.label"
      :title="tool.label"
      @click="tool.action()"
    />
  </div>
</template>
<style scoped>
.cn-tools select {
  background: white;
  border: none;
  color: #375767;
  font: 550 12px system-ui;
  padding: 6px;
  cursor: pointer;
}

@media (max-width: 700px) {
  .cn-tools select {
    width: 85px;
  }
}
</style>
