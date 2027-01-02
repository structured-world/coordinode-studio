<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { QPagination } from "quasar";
import type { RecordView } from "../../services/tools";

const props = defineProps<{ rows: RecordView[]; title: string }>();
const emit = defineEmits<{
  transactions: [session: string];
  target: [name: string];
}>();
const filter = defineModel<string>("filter", { default: "" });
const columns = computed(() => [
  ...new Set(props.rows.flatMap((row) => Object.keys(row))),
]);
const facets = computed(() =>
  columns.value
    .filter((c) =>
      [
        "kind",
        "state",
        "role",
        "status",
        "integrity",
        "outcome",
        "Change",
        "inUse",
        "unfit",
      ].includes(c),
    )
    .map((c) => ({
      name: c,
      values: [
        ...new Set(props.rows.map((r) => r[c]).filter((s): s is string => !!s)),
      ].sort(),
    })),
);
const selected = ref<Record<string, string>>({});
const page = ref(1);
const size = 25;
const visible = computed(() => {
  const term = filter.value.trim().toLowerCase();
  return props.rows.filter(
    (row) =>
      Object.entries(selected.value).every(
        ([key, v]) => !v || row[key] === v,
      ) &&
      (!term ||
        Object.values(row).some((value) => value.toLowerCase().includes(term))),
  );
});
watch(visible, () => (page.value = 1));
watch(
  () => props.rows,
  () => {
    selected.value = {};
    filter.value = "";
  },
);
</script>
<template>
  <div v-if="title === 'Storage'" class="storage">
    <div v-for="(value, key) in rows[0]" :key="key">
      <small>{{ key }}</small
      ><b>{{ value }}</b>
    </div>
  </div>
  <template v-else>
    <div class="cn-lab-row">
      <input
        type="search"
        :aria-label="'Filter ' + title"
        v-model="filter"
        placeholder="Search all fields"
      />
      <select
        v-for="facet in facets"
        :key="facet.name"
        :aria-label="'Filter by ' + facet.name"
        :value="selected[facet.name] ?? ''"
        @change="
          selected[facet.name] = ($event.target as HTMLSelectElement).value
        "
      >
        <option value="">All · {{ facet.name }}</option>
        <option v-for="value in facet.values" :key="value">{{ value }}</option>
      </select>
      <span role="status">{{ visible.length }} of {{ rows.length }}</span>
      <button
        v-if="filter || Object.values(selected).some(Boolean)"
        @click="
          filter = '';
          selected = {};
        "
      >
        Clear filters
      </button>
    </div>
    <div class="cn-grid">
      <table :aria-label="title">
        <thead>
          <tr>
            <th v-for="c in columns" :key="c">{{ c }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, i) in visible.slice((page - 1) * size, page * size)"
            :key="i"
          >
            <td v-for="c in columns" :key="c">
              <button
                v-if="title === 'Sessions' && c === 'session' && row[c]"
                @click="emit('transactions', row[c]!)"
                title="Show attached transactions"
              >
                {{ row[c] }}
              </button>
              <button
                v-else-if="
                  ['Builds', 'Checks'].includes(title) &&
                  ['index', 'operation'].includes(c) &&
                  row[c]
                "
                @click="emit('target', row[c]!)"
                title="Select for inspection"
              >
                {{ row[c] }}
              </button>
              <span
                v-else-if="Object.hasOwn(row, c)"
                :class="{
                  badge: facets.some((f) => f.name === c),
                  warning: /^(FAILED|SUSPECT|NOT_SERVING|OFFLINE|ERROR)$/.test(
                    row[c]!,
                  ),
                }"
                >{{ row[c] }}</span
              >
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <q-pagination
      v-if="visible.length > size"
      v-model="page"
      :max="Math.ceil(visible.length / size)"
      :max-pages="6"
      boundary-numbers
      color="teal-8"
    />
  </template>
</template>
<style scoped>
.storage {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.storage div {
  border-radius: 8px;
  background: #eff6f6;
  padding: 14px;
  flex: auto;
}
.storage b {
  font-size: 20px;
}
.badge {
  color: #145958;
  background: #e4f2f0;
  border-radius: 4px;
  padding: 3px 5px;
}
.warning {
  color: #913516;
  background: #fff0db;
}
.cn-grid {
  max-height: 44vh;
  font-variant-numeric: tabular-nums;
}
th {
  position: sticky;
  top: 0;
}
</style>
