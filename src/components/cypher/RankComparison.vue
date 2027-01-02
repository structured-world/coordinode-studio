<script setup lang="ts">
import { computed, ref } from "vue";
import { QPagination } from "quasar";
import {
  rankChange,
  rankingMetric,
  type RankedSource,
} from "../../cypher/ranking";
import type { DistanceMetric } from "../../protos/coordinode/v1/query/vector";
const props = defineProps<{
  hits: RankedSource[];
  metric: DistanceMetric;
  hybrid: boolean;
  vector: boolean;
  text: boolean;
}>();
const emit = defineEmits<{
  open: [id: string];
  trace: [side: "vector" | "hybrid", index: number];
}>();
const filter = ref("");
const page = ref(1);
const facets = computed(() => {
  const counts = new Map<string, number>();
  for (const hit of props.hits) {
    const key = hit.vectorRank && hit.hybridRank ? "Both" : rankChange(hit);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
});
const visible = computed(() =>
  props.hits.filter(
    (h) =>
      !filter.value ||
      (filter.value === "Both"
        ? h.vectorRank && h.hybridRank
        : rankChange(h) === filter.value),
  ),
);
const scales = computed(() => {
  const values = props.hits
    .flatMap((h) => [h.vector, h.hybrid])
    .filter((n): n is number => n !== undefined && Number.isFinite(n));
  const text = props.hits
    .map((h) => h.score)
    .filter((n): n is number => n !== undefined && Number.isFinite(n));
  const range = (values: number[]) =>
    values.length
      ? { min: Math.min(...values), max: Math.max(...values) }
      : undefined;
  return { vectors: range(values), text: range(text) };
});
const scale = computed(() => rankingMetric(props.metric));
const higher = computed(() => scale.value.order === "DESC");
const columns = computed(() =>
  (["vector", "hybrid", "text"] as const).filter((k) => props[k]),
);
function score(hit: RankedSource, k: "vector" | "hybrid" | "text") {
  return k === "text" ? hit.score : hit[k];
}
function displayScore(value: number | undefined) {
  return value === undefined
    ? "No score"
    : String(Number(value.toPrecision(6)));
}
function width(h: RankedSource, k: "vector" | "hybrid" | "text") {
  const range = k === "text" ? scales.value.text : scales.value.vectors;
  const v = score(h, k);
  if (!range || v === undefined || !Number.isFinite(v)) return;
  if (range.min === range.max) return "100%";
  const x = (v - range.min) / (range.max - range.min);
  return (k === "text" || higher.value ? x : 1 - x) * 100 + "%";
}
</script>
<template>
  <section aria-label="Source rankings">
    <p v-if="!hits.length">No matches</p>
    <template v-else>
      <div class="cn-lab-row">
        <button
          :class="{ primary: !filter }"
          @click="
            filter = '';
            page = 1;
          "
        >
          All {{ hits.length }}
        </button>
        <button
          v-for="[key, count] in facets"
          :key="key"
          :class="{ primary: filter === key }"
          @click="
            filter = key;
            page = 1;
          "
        >
          {{ key }} {{ count }}
        </button>
      </div>
      <p v-if="scales.vectors">
        {{ scale.label }} · {{ higher ? "higher" : "lower" }} is closer. Bars
        compare returned scores from {{ displayScore(scales.vectors.min) }} to
        {{ displayScore(scales.vectors.max) }}.
        <span v-if="text">Text uses a separate scale.</span>
      </p>
      <small v-if="hybrid && vector"
        >Rank change uses the first row for each node. A missing rank means the
        source was outside the returned results.</small
      >
      <div class="cn-grid">
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th v-for="k in columns" :key="k">{{ k }}</th>
              <th v-if="hybrid && vector">Change</th>
            </tr>
          </thead>
          <tbody
            v-for="h in visible.slice((page - 1) * 20, page * 20)"
            :key="h.id"
          >
            <tr>
              <td>
                <b v-if="h.traces">#{{ h.id }}</b
                ><button v-else @click="emit('open', h.id)">#{{ h.id }}</button>
              </td>
              <td v-for="k in columns" :key="k">
                <template v-if="h[`${k}Rank`]">
                  <b>#{{ h[`${k}Rank`] }}</b> ·
                  <span :title="score(h, k)?.toString()">{{
                    displayScore(score(h, k))
                  }}</span>
                  <div
                    v-if="k === 'hybrid' && h.bm25 !== undefined"
                    :title="String(h.bm25)"
                  >
                    BM25 {{ displayScore(h.bm25) }}
                  </div>
                  <div v-if="width(h, k)" class="scale">
                    <div :class="k" :style="{ width: width(h, k) }"></div>
                  </div>
                </template>
              </td>
              <td v-if="hybrid && vector">{{ rankChange(h) }}</td>
            </tr>
            <tr v-if="h.traces || h.snippet">
              <td :colspan="columns.length + 1 + (hybrid && vector ? 1 : 0)">
                <small v-if="h.snippet">{{ h.snippet }}</small>
                <div v-for="t in h.traces" :key="t.side + t.rank" class="path">
                  <button @click="emit('trace', t.side, t.rank - 1)">
                    Trace {{ t.side }} #{{ t.rank }}
                  </button>
                  <span v-for="(path, i) in t.paths" :key="i">{{ path }}</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <q-pagination
        v-if="visible.length > 20"
        v-model="page"
        :max="Math.ceil(visible.length / 20)"
        :max-pages="6"
        boundary-numbers
        color="teal-8"
      />
    </template>
  </section>
</template>
<style scoped>
table {
  font-variant-numeric: tabular-nums;
}
th {
  text-transform: capitalize;
}
.scale {
  height: 6px;
  border-radius: 4px;
  background: #e8eff2;
  margin-top: 6px;
}
.scale div {
  height: 100%;
  border-radius: 4px;
}
.vector {
  background: #466db9;
}
.hybrid {
  background: #008276;
}
.text {
  background: #af6a19;
}
.path {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 2px 6px 2px 0;
}
</style>
