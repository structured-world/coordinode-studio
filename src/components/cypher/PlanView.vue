<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { QIcon } from "quasar";
import { inspectPlan, type Plan } from "../../cypher/plan";
const props = defineProps<{ plan: Plan }>();
const collapsed = ref(new Set<number>());
const review = ref(false);
const tree = computed(() => inspectPlan(props.plan));
const checks = computed(() => tree.value.steps.filter((s) => s.check));
const metrics = computed(() => [
  {
    name: "Output rows",
    estimate: tree.value.rows,
    actual: props.plan.measuredRows,
  },
  {
    name: "Time (ms)",
    estimate: tree.value.time,
    actual: props.plan.executionMs,
  },
]);
watch(
  () => props.plan,
  () => {
    collapsed.value.clear();
    review.value = false;
  },
);
function toggle(id: number) {
  if (!collapsed.value.delete(id)) collapsed.value.add(id);
}
const steps = computed(() => {
  if (review.value) return checks.value;
  let hidden: number | undefined;
  return tree.value.steps.filter((s) => {
    if (hidden !== undefined && s.depth > hidden) return false;
    hidden = collapsed.value.has(s.id) ? s.depth : undefined;
    return true;
  });
});
</script>
<template>
  <section class="plan" aria-label="Execution plan">
    <header>
      <h2>{{ plan.profile ? "PROFILE" : "EXPLAIN" }}</h2>
      <span v-if="!plan.profile">Estimated plan · statement not executed</span>
      <span v-else-if="plan.measuredRows !== undefined"
        >Measured execution · query totals only</span
      >
      <span v-else>No execution measurements</span>
      <b v-if="tree.cost !== undefined">Estimated cost {{ tree.cost }}</b>
    </header>
    <div class="metrics">
      <div v-for="m in metrics" :key="m.name">
        <strong>{{ m.name }}</strong>
        <template v-for="k in ['estimate', 'actual'] as const" :key="k">
          <template v-if="m[k] !== undefined">
            <small>{{ k }}</small>
            <span class="track"
              ><i
                :class="k"
                :style="{
                  width:
                    (100 * m[k]!) /
                      (Math.max(m.actual ?? 0, m.estimate ?? 0) || 1) +
                    '%',
                }"
            /></span>
            <b>{{ m[k] }}</b>
          </template>
        </template>
      </div>
    </div>
    <pre v-for="(note, index) in tree.notes" :key="index">{{ note }}</pre>
    <nav>
      <b>{{ tree.steps.length }} operators</b>
      <button
        v-if="checks.length"
        :aria-pressed="review"
        @click="review = !review"
      >
        {{
          review
            ? "Show tree"
            : "Inspect potential costs (" + checks.length + ")"
        }}
      </button>
      <button v-if="collapsed.size && !review" @click="collapsed.clear()">
        Expand all
      </button>
    </nav>
    <ol>
      <li
        v-for="op in steps"
        :key="op.id"
        :style="{
          marginLeft: review ? '0' : Math.min(op.depth, 18) * 18 + 'px',
        }"
      >
        <div class="line">
          <button
            v-if="op.branch && !review"
            :aria-expanded="!collapsed.has(op.id)"
            :aria-label="'Toggle ' + op.name"
            @click="toggle(op.id)"
          >
            <q-icon
              :name="collapsed.has(op.id) ? 'chevron_right' : 'expand_more'"
              size="18px"
            />
          </button>
          <b>{{ op.name }}</b>
          <span v-if="op.access">{{ op.access }}</span>
          <small v-if="op.rows !== undefined">Est. rows {{ op.rows }}</small>
        </div>
        <code v-if="op.detail">{{ op.detail }}</code>
        <div v-if="op.check" class="check">
          <q-icon name="manage_search" size="16px" /> {{ op.check }}
        </div>
      </li>
    </ol>
    <details>
      <summary>Original plan</summary>
      <pre>{{
        plan.tree ? JSON.stringify(plan.tree, null, 2) : plan.text
      }}</pre>
    </details>
  </section>
</template>
<style scoped>
.plan {
  padding: 16px;
  flex: 1;
  overflow: auto;
  background: #f6f9fa;
  color: #264656;
  font: 13px/1.45 system-ui;
  font-variant-numeric: tabular-nums;
}
header,
nav,
.line {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
h2 {
  font: 650 17px system-ui;
  margin: 0;
}
header b,
.line small {
  margin-left: auto;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(230px, 100%), 1fr));
  gap: 10px;
  margin: 12px 0;
}
.metrics > div,
li {
  background: white;
  border: 1px solid #d5e0e3;
  padding: 10px 12px;
  border-radius: 7px;
}
.metrics > div {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 4px 12px;
}
strong {
  grid-column: 1/-1;
}
small {
  font-size: 12px;
  color: #496675;
}
.track {
  background: #edf2f4;
  border-radius: 5px;
  height: 7px;
}
i.estimate,
i.actual {
  display: block;
  background: #8099bd;
  height: 100%;
  border-radius: 5px;
}
i.actual {
  background: #00877a;
}
ol {
  list-style: none;
  padding: 0;
}
li {
  margin-bottom: 10px;
  position: relative;
  border-left: 3px solid #078579;
}
li + li:before {
  content: "";
  position: absolute;
  top: -11px;
  height: 10px;
  border-left: 1px solid #77909b;
}
button,
summary {
  cursor: pointer;
}
button {
  color: #00695c;
  border: 0;
  border-radius: 4px;
  background: #e1f1ef;
  padding: 4px 8px;
  font: inherit;
}
.line button {
  padding: 2px;
}
.line b,
code {
  font: 600 13px monospace;
  overflow-wrap: anywhere;
}
code {
  display: block;
  font-weight: 400;
  margin-top: 5px;
}
.line span {
  background: #def4ef;
  color: #006359;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 12px;
}
.check {
  margin-top: 5px;
  color: #88540d;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
