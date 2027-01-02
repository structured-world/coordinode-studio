<script setup lang="ts">
import { computed, ref } from "vue";
import { QIcon } from "quasar";
import PlanView from "./cypher/PlanView.vue";
import { statements } from "../graph/scene";
import type { Item } from "../graph/graph";
import type { useResultTable } from "../composables/useResultTable";
import type { Workbench } from "../composables/useWorkbench";
const props = defineProps<{
  store: Workbench["selected"]["value"]["store"];
  grid: ReturnType<typeof useResultTable>;
  items: Item[];
  registry: Map<string, Item>;
  itemTitle: (id: string) => string;
}>();
const emit = defineEmits<{ inspect: [id: string]; clearFilters: [] }>();
const { table, columns, sortBy, sortColumn, shownRows, rowFilter } = props.grid;
const findText = ref("");
defineExpose({
  reset() {
    findText.value = "";
    props.grid.resetTable();
  },
});
const facts = computed(() => statements(props.items));
function rowNode(row: Record<string, string>, column: string) {
  return !!row[column + ".__label__"] && props.registry.has(row[column]!);
}

const results = computed(() =>
  facts.value.filter(
    (f) =>
      !findText.value ||
      [
        props.itemTitle(f.subject),
        f.predicate,
        f.link ? props.itemTitle(f.link) : f.object,
      ].some((s) => s.toLowerCase().includes(findText.value.toLowerCase())),
  ),
);

function inspect(id: string) {
  emit("inspect", id);
}
</script>
<template>
  <PlanView v-if="store.view === 'plan' && store.plan" :plan="store.plan" />
  <div v-if="store.view === 'facts'" class="cn-table facts">
    <input
      type="search"
      v-model="findText"
      aria-label="Filter facts"
      placeholder="Find a subject, predicate or value"
    />
    <span>{{ results.length }} facts in view</span>
    <table>
      <thead>
        <tr>
          <th>Subject</th>
          <th>Predicate</th>
          <th>Object or value</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in results" :key="i">
          <td>
            <button @click="inspect(row.subject)">
              {{ itemTitle(row.subject) }}
            </button>
          </td>
          <td>
            <button v-if="row.edge" @click="inspect(row.edge)">
              {{ row.predicate }} ↗</button
            ><template v-else>{{ row.predicate }}</template>
          </td>
          <td>
            <button v-if="row.link" @click="inspect(row.link)">
              {{ itemTitle(row.link) }}</button><template v-else>{{
              row.object
            }}</template>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div v-if="store.view === 'table'" class="cn-table">
    <div v-if="table.length" class="facts">
      <input
        v-model="rowFilter"
        type="search"
        aria-label="Filter rows"
        placeholder="Search result rows"
      />
      <span
        >{{ shownRows.length }} of {{ table.length }} rows · CSV follows the
        table</span
      >
    </div>
    <table v-if="table.length">
      <thead>
        <tr>
          <th
            v-for="col in columns"
            :key="col"
            :aria-sort="
              sortBy?.field === col
                ? sortBy.descending
                  ? 'descending'
                  : 'ascending'
                : 'none'
            "
          >
            <button @click="sortColumn(col)">
              {{ col
              }}<q-icon
                :name="
                  sortBy?.field === col
                    ? sortBy.descending
                      ? 'south'
                      : 'north'
                    : 'unfold_more'
                "
              />
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in shownRows" :key="i">
          <td v-for="col in columns" :key="col">
            <button
              v-if="rowNode(row, col)"
              class="cell-link"
              @click="
                emit('clearFilters');
                inspect(row[col]!);
              "
            >
              {{ row[col] }} ↗</button
            ><template v-else>{{ row[col] }}</template>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-else class="cn-empty">
      {{
        store.committed
          ? "Statement committed without result rows"
          : store.ms === undefined
            ? "No result yet"
            : "No rows returned"
      }}
    </div>
  </div>
</template>
<style scoped>
.facts input {
  width: min(380px, 65%);
  margin: 14px;
  padding: 8px;
  border: var(--line);
  border-radius: 7px;
}
.facts button:not(.q-btn) {
  color: #007569;
  font-weight: 600;
}
.cn-table td button.cell-link:not(.q-btn) {
  color: #007569;
  text-decoration: underline;
}
.cn-table tr:hover td {
  background: #f3faf9;
}
.cn-table th button:not(.q-btn) {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  font-weight: 650;
}
table {
  border-collapse: collapse;
  width: 100%;
  text-align: left;
  font: 13px monospace;
}
td,
th {
  padding: 12px;
  border: var(--line);
  min-width: 100px;
  max-width: 380px;
  overflow-wrap: anywhere;
}
th {
  position: sticky;
  top: 0;
  background: #edf3f4;
}
</style>
