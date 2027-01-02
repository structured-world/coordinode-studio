<script setup lang="ts">
import { QBtn } from "quasar";
import type { Item, Direction } from "../../graph/graph";
import type { Schema } from "../../cypher/schema";
defineProps<{
  selected: Item;
  neighborsInView: Item[];
  vertices: Item[];
  title: (item: Item) => string;
  itemTitle: (id: string) => string;
  live: Schema;
  busy: boolean;
}>();
const emit = defineEmits<{
  navigate: [id: string];
  expand: [id: string, path?: boolean];
}>();
const direction = defineModel<Direction>("direction", { required: true });
const edgeType = defineModel<string>("edgeType", { required: true });
const destination = defineModel<string>("destination", { required: true });
</script>
<template>
  <div v-if="selected.source" class="endpoints">
    <button
      v-for="(n, pos) in [selected.source, selected.target!]"
      :key="pos"
      @click="emit('navigate', n)"
    >
      <em>{{ pos === 0 ? "From" : "To" }}</em>
      {{ vertices.find((v) => v.id === n)?.caption }}
    </button>
  </div>
  <details
    class="neighbors"
    v-if="!selected.source && neighborsInView.length"
    open
  >
    <summary>Connections · {{ neighborsInView.length }}</summary>
    <button
      v-for="e in neighborsInView"
      :key="e.id"
      @click="
        emit('navigate', e.source === selected.id ? e.target! : e.source!)
      "
    >
      <span>{{ e.source === selected.id ? "→" : "←" }} {{ e.kind }}</span
      ><em>{{
        itemTitle(e.source === selected.id ? e.target! : e.source!)
      }}</em>
    </button>
  </details>
  <dl>
    <template v-for="(value, key) in selected.props" :key="key"
      ><dt>{{ key }}</dt>
      <dd>
        {{
          selected.nodeType?.property === key
            ? selected.nodeType.name + " (" + value + ")"
            : value
        }}
      </dd></template
    >
  </dl>

  <slot />
  <div class="traverse" v-if="!selected.source">
    <small>Traversal</small>
    <select aria-label="Direction" v-model="direction">
      <option value="both">Both directions</option>
      <option value="in">Incoming</option>
      <option value="out">Outgoing</option>
    </select>
    <select aria-label="Relationship type" v-model="edgeType">
      <option value="">All types</option>
      <option v-for="rel in live.relationships" :key="rel.name">
        {{ rel.name }}
      </option>
    </select>
    <q-btn
      outline
      no-caps
      label="Expand neighbors"
      icon="open_with"
      :disable="busy"
      @click="emit('expand', selected.id)"
    />
    <select aria-label="Path destination" v-model="destination">
      <option value="">Select destination</option>
      <option
        v-for="v in vertices.filter((n) => n.id !== selected?.id)"
        :value="v.id"
        :key="v.id"
      >
        {{ title(v) }} · {{ v.id }}
      </option>
    </select>
    <q-btn
      flat
      no-caps
      label="Shortest path"
      icon="route"
      :disable="
        busy || !vertices.some((v) => v.id === destination && v !== selected)
      "
      @click="emit('expand', selected.id, true)"
    />
  </div>
</template>
<style scoped>
.neighbors {
  margin: 14px 0;
  color: #15706d;
}
.neighbors summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
}
.neighbors[open] {
  max-height: 180px;
  overflow: auto;
}
.traverse {
  display: grid;
  gap: 8px;
  margin-top: 16px;
}
.traverse select {
  width: 100%;
  min-width: 0;
  background: white;
  border: var(--line);
  border-radius: 5px;
  padding: 8px;
  color: inherit;
}

button:not(.q-btn) {
  cursor: pointer;
  border: none;
  background: none;
  color: #46616f;
  font: inherit;
  text-align: left;
}
button:not(.q-btn):hover {
  background: #ecf5f4;
}
button:not(.q-btn) {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px 0;
  border-bottom: var(--line);
}
em {
  margin-left: auto;
  font-style: normal;
  font-size: 11px;
  color: #516672;
}
small,
dt {
  display: block;
  color: #57707c;
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 1px;
  text-transform: uppercase;
  margin-bottom: 8px;
}
dd {
  margin: 0 0 16px;
  white-space: pre-wrap;
}
</style>
