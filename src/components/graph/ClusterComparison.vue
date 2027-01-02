<script setup lang="ts">
import { computed, ref } from "vue";
import { QDialog, QCard, QBtn } from "quasar";
import { displayKind, type Item } from "../../graph/graph";
const props = defineProps<{
  groups: string[][];
  registry: Map<string, Item>;
  visible: Item[];
  color: (item: Item) => string;
}>();
const emit = defineEmits<{ close: []; zoom: [ids: string[]] }>();
const left = ref(0),
  right = ref(1);
const groups = computed(() =>
  props.groups.map((ids, i) => ({
    ids,
    i,
    label: "Group " + (i + 1) + " · " + ids.length + " nodes · #" + ids[0],
  })),
);
const stats = computed(() =>
  [left.value, right.value].map((index) => {
    const members = groups.value[index]!.ids;
    const ids = new Set(members);
    const kinds = new Map<string, { color: string; count: number }>();
    let internal = 0,
      incoming = 0,
      outgoing = 0;
    for (const id of members) {
      const item = props.registry.get(id);
      if (!item) continue;
      const kind = displayKind(item);
      const bucket = kinds.get(kind);
      if (bucket) bucket.count++;
      else kinds.set(kind, { color: props.color(item), count: 1 });
    }
    for (const edge of props.visible) {
      if (!edge.source) continue;
      if (ids.has(edge.source)) {
        if (ids.has(edge.target!)) internal++;
        else outgoing++;
      } else if (ids.has(edge.target!)) incoming++;
    }
    return { members, kinds, internal, incoming, outgoing };
  }),
);
const labels = computed(() =>
  [...new Set(stats.value.flatMap((s) => [...s.kinds.keys()]))].sort(),
);
const links = ["internal", "incoming", "outgoing"] as const;
</script>
<template>
  <q-dialog :model-value="true" @hide="emit('close')">
    <q-card class="compare">
      <div class="row items-center justify-between">
        <h2>Compare clusters</h2>
        <q-btn
          flat
          round
          dense
          icon="close"
          aria-label="Close comparison"
          @click="emit('close')"
        />
      </div>
      <p>
        Screen groups at the current zoom. Counts include visible links only.
      </p>
      <table>
        <thead>
          <tr>
            <th>Selection</th>
            <th v-for="(_, i) in stats" :key="i">
              <select
                :aria-label="'Cluster ' + (i + 1)"
                :value="i ? right : left"
                @change="
                  i
                    ? (right = Number(
                        ($event.target as HTMLSelectElement).value,
                      ))
                    : (left = Number(
                        ($event.target as HTMLSelectElement).value,
                      ))
                "
              >
                <option
                  v-for="g in groups"
                  :key="g.i"
                  :value="g.i"
                  :disabled="g.i === (i ? left : right)"
                >
                  {{ g.label }}
                </option>
              </select>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="kind in labels" :key="kind">
            <th>{{ kind }}</th>
            <td v-for="(s, i) in stats" :key="i">
              {{ s.kinds.get(kind)?.count ?? 0 }} / {{ s.members.length }}
              <div class="bar">
                <div
                  v-if="s.kinds.has(kind)"
                  :style="{
                    width:
                      (100 * s.kinds.get(kind)!.count) / s.members.length + '%',
                    background: s.kinds.get(kind)!.color,
                  }"
                />
              </div>
            </td>
          </tr>
          <tr v-for="link in links" :key="link">
            <th>{{ link }} links</th>
            <td v-for="(s, i) in stats" :key="i">{{ s[link] }}</td>
          </tr>
          <tr>
            <th>Explore</th>
            <td v-for="(s, i) in stats" :key="i">
              <q-btn
                outline
                no-caps
                color="teal-8"
                label="Zoom to group"
                @click="emit('zoom', s.members)"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </q-card>
  </q-dialog>
</template>
<style scoped>
.compare {
  width: 720px;
  max-width: 94vw;
  padding: 20px;
  color: #234854;
  font: 14px/1.5 system-ui;
}
h2 {
  font: 650 20px system-ui;
  margin: 0;
}
table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
th,
td {
  text-align: left;
  padding: 10px;
  border-bottom: 1px solid #d5e0e3;
  overflow-wrap: anywhere;
}
select {
  max-width: 100%;
  padding: 6px;
  border: 1px solid #bcced4;
  border-radius: 4px;
  background: white;
}
.bar {
  margin-top: 5px;
  height: 7px;
  background: #edf2f4;
  border-radius: 4px;
}
.bar > div {
  height: 100%;
  border-radius: 4px;
}
</style>
