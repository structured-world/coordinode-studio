<script setup lang="ts">
import { computed, ref, onBeforeUnmount, shallowRef } from "vue";
import { DistanceMetric } from "../../protos/coordinode/v1/query/vector";
import type { Schema } from "../../cypher/schema";
import type { Workbench } from "../../composables/useWorkbench";
import {
  bind,
  vector,
  type Draft,
  type Parameter,
  type Run,
} from "../../cypher/workbench";
import { identifier as q, type Execute } from "../../graph/graph";
import { evidence, type Tools, type Search } from "../../services/tools";
import {
  joinRankings,
  rankingMetric,
  searchLiteral,
  type RankedSource,
} from "../../cypher/ranking";
import RankComparison from "./RankComparison.vue";
const props = defineProps<{
  execute: Execute;
  book: Workbench;
  store: Workbench["selected"]["value"]["store"];
  schema: Schema;
  tools: Tools | undefined;
}>();
const emit = defineEmits<{
  apply: [draft: Draft, run: boolean];
  restore: [run: Run, row?: number];
  trace: [row: number];
}>();
const label = ref(""),
  property = ref(""),
  embedding = ref(""),
  text = ref(""),
  field = ref(""),
  edge = ref(""),
  start = ref(""),
  depth = ref(1),
  limit = ref(10);
const metric = ref(DistanceMetric.COSINE);
const results = ref<Search>(),
  error = ref(""),
  busy = ref(false);
const source = computed(() => evidence(props.store.rows));
const ranked = shallowRef<RankedSource[]>([]);
const submitted = ref({
  metric: metric.value,
  vector: false,
  hybrid: false,
  text: false,
});
const controller = new AbortController();
onBeforeUnmount(() => controller.abort());
async function compare() {
  if (!props.tools?.retrieve || busy.value) return;
  comparison.value = [];
  submitted.value = {
    metric: metric.value,
    vector: !!embedding.value,
    hybrid: !!start.value,
    text: !!text.value,
  };
  error.value = "";
  busy.value = true;
  results.value = undefined;
  try {
    results.value = await props.tools.retrieve(
      {
        label: label.value,
        property: property.value,
        values: embedding.value ? vector(embedding.value) : [],
        metric: metric.value,
        limit: limit.value,
        start: start.value,
        edge: edge.value,
        depth: depth.value,
        text: text.value,
      },
      controller.signal,
    );
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
function draft(hybrid: boolean): Draft {
  const parameters: Parameter[] = [];
  if (
    !label.value ||
    (!embedding.value && !text.value) ||
    !Number.isInteger(limit.value) ||
    limit.value < 1 ||
    limit.value > 500
  )
    throw Error("Choose a label, a vector or text, and 1 to 500 results");
  const path = hybrid && start.value;
  if (
    path &&
    (!edge.value ||
      !Number.isInteger(depth.value) ||
      depth.value < 1 ||
      depth.value > 10)
  )
    throw Error("Choose a relationship and 1 to 10 hops");
  let query =
    "MATCH " +
    (path ? "p = (a)-[:" + q(edge.value) + "*1.." + depth.value + "]->" : "") +
    "(n:" +
    q(label.value) +
    ")";
  const where = [];
  if (path) {
    parameters.push({ key: "start", type: "Integer", text: start.value });
    where.push("id(a) = $start");
  }
  if (hybrid && text.value) {
    if (!field.value) throw Error("Enter a full-text property");
    where.push(
      "text_match(n." + q(field.value) + ", " + searchLiteral(text.value) + ")",
    );
  }
  if (where.length) query += " WHERE " + where.join(" AND ");
  query += " RETURN " + (path ? "p, a, " : "") + "n";
  if (hybrid && text.value) query += ", text_score() AS bm25";
  if (embedding.value) {
    if (!property.value) throw Error("Choose a vector property");
    vector(embedding.value);
    parameters.push({
      key: "embedding",
      type: "Vector",
      text: embedding.value,
    });
    const { cypher, order } = rankingMetric(metric.value);
    const score = cypher + "(n." + q(property.value) + ", $embedding)";
    query += "," + score + " AS score ORDER BY score " + order;
  }
  return {
    name: hybrid ? "Hybrid" : "Vector",
    query: query + " LIMIT " + limit.value,
    parameters,
  };
}
function prepare(hybrid: boolean) {
  try {
    emit("apply", draft(hybrid), false);
  } catch (e) {
    error.value = String(e);
  }
}
const comparison = shallowRef<Run[]>([]);
function traceSource(side: "vector" | "hybrid", index: number) {
  emit("restore", comparison.value[side === "vector" ? 0 : 1]!, index);
}
async function compareCypher() {
  busy.value = true;
  error.value = "";
  results.value = undefined;
  comparison.value = [];
  try {
    const drafts = [draft(false), draft(true)];
    submitted.value = {
      metric: metric.value,
      vector: true,
      hybrid: true,
      text: false,
    };
    const completed: Run[] = [];
    for (const d of drafts) {
      const at = Date.now();
      const data = await props.execute(
        d.query,
        controller.signal,
        bind(d.parameters, d.query),
      );
      if (controller.signal.aborted) return;
      const run = {
        ...d,
        ...data,
        at,
        ms: Date.now() - at,
        stats: data.stats ?? {},
      };
      completed.push(run);
      props.book.remember(run);
    }
    ranked.value = joinRankings(completed[0]!.rows, completed[1]!.rows);
    comparison.value = completed;
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
function open(id: string) {
  emit(
    "apply",
    {
      name: "Source",
      query: "MATCH (n) WHERE id(n) = $id RETURN n",
      parameters: [{ key: "id", type: "Integer", text: id }],
    },
    true,
  );
}
</script>
<template>
  <p>
    Inspect sources, paths and scores in result order. Prepare a Cypher query to
    combine text filters, traversal and distance.
  </p>
  <div class="cn-lab-row">
    <select v-model="label" aria-label="Retrieval label">
      <option value="">Label</option>
      <option v-for="l in schema.labels" :key="l.name">{{ l.name }}</option>
    </select>
    <input
      v-model="property"
      placeholder="Vector property"
      aria-label="Vector property"
    />
    <input
      v-model.number="limit"
      type="number"
      min="1"
      max="500"
      aria-label="Result limit"
    />
  </div>
  <div class="cn-lab-row">
    <input
      v-model="embedding"
      placeholder="Embedding [0.2, 0.8]"
      aria-label="Embedding"
    />
    <select v-model="metric" aria-label="Distance metric">
      <option
        v-for="m in [
          DistanceMetric.COSINE,
          DistanceMetric.DOT,
          DistanceMetric.L1,
          DistanceMetric.L2,
        ]"
        :key="m"
        :value="m"
      >
        {{ DistanceMetric[m] }}
      </option>
    </select>
  </div>
  <div class="cn-lab-row">
    <input v-model="field" placeholder="Text property" /><input
      v-model="text"
      placeholder="Search text"
    />
  </div>
  <p v-if="text">
    Cypher includes the search text in the statement and query history.
  </p>
  <div class="cn-lab-row">
    <input v-model="start" placeholder="Start node ID" /><select
      v-model="edge"
      aria-label="Traversal"
    >
      <option value="">Relationship</option>
      <option v-for="e in schema.relationships" :key="e.name">
        {{ e.name }}
      </option></select
    ><label
      >Hops <input type="number" v-model.number="depth" min="1" max="10"
    /></label>
  </div>
  <div class="cn-lab-row">
    <button :disabled="!embedding" @click="prepare(false)">Vector query</button
    ><button @click="prepare(true)">Hybrid query</button
    ><button
      class="primary"
      :disabled="busy || !embedding || !(start || text)"
      @click="compareCypher"
    >
      Compare Cypher results
    </button>
  </div>
  <template v-if="comparison.length">
    <div v-for="r in comparison" :key="r.name" class="cn-lab-row">
      <button @click="emit('restore', r)">Open {{ r.name }}</button>
      {{ r.rows.length }} rows · {{ r.ms }} ms
      <details>
        <summary>Statement</summary>
        <code>{{ r.query }}</code>
      </details>
    </div>
    <RankComparison :hits="ranked" v-bind="submitted" @trace="traceSource" />
  </template>
  <h3 v-if="tools?.retrieve">Compare server rankings</h3>
  <p v-if="tools?.retrieve">
    Vector searches the label. Hybrid searches from the start node. Text
    searches the label separately. Scores are not added together.
  </p>
  <div v-if="tools?.retrieve" class="cn-lab-row">
    <button class="primary" :disabled="busy" @click="compare">
      Compare rankings
    </button>
  </div>
  <p v-if="error" role="alert">{{ error }}</p>
  <template v-if="results">
    <p v-for="h in results.health" :key="h">{{ h }}</p>
    <RankComparison :hits="results.hits" v-bind="submitted" @open="open" />
  </template>
  <h3 v-if="source.length">Current result · {{ source.length }} rows</h3>
  <article v-for="r in source" :key="r.rank">
    <b>#{{ r.rank }} {{ r.source }}</b>
    <button
      v-if="r.source || r.paths.length"
      @click="emit('trace', r.rank - 1)"
    >
      Highlight on graph
    </button>
    <div v-for="p in r.paths" :key="p">{{ p }}</div>
    <div v-for="[k, v] in r.scores" :key="k">{{ k }} · {{ v }}</div>
  </article>
</template>
