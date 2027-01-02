<script setup lang="ts">
import { computed } from "vue";
import { comparisonCells, type Row } from "../../graph/graph";
import RecordTable from "./RecordTable.vue";
const props = defineProps<{ diff: { added: Row[]; removed: Row[] } }>();
const records = computed(() => {
  function record(change: string, row: Row) {
    const cells: Record<string, string> = { Change: change };
    for (const [key, value] of Object.entries(row.fields)) {
      const typed = row[comparisonCells]?.[key];
      cells["$" + key] =
        typed !== undefined
          ? JSON.stringify(typed)
          : (row.types?.[key] ? row.types[key] + " · " : "") + value;
    }
    for (const [key, path] of Object.entries(row.paths))
      cells["$" + key] = JSON.stringify(path);
    if (row.nodeTypes) cells["Node types"] = JSON.stringify(row.nodeTypes);
    return cells;
  }
  return [
    ...props.diff.added.map((r) => record("Added", r)),
    ...props.diff.removed.map((r) => record("Removed", r)),
  ];
});
</script>
<template>
  <RecordTable
    v-if="records.length"
    :rows="records"
    title="Result differences"
  />
</template>
