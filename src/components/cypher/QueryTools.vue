<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from "vue";
import { QDialog, QCard, QBtn, QIcon, exportFile } from "quasar";
import {
  collectionBytes,
  type Workbench,
} from "../../composables/useWorkbench";
import { conflicts, scalarType, type Schema } from "../../cypher/schema";
import type { Execute } from "../../graph/graph";
import type { Tools } from "../../services/tools";
import {
  bind,
  compare,
  names,
  pageQuery,
  phrase,
  types,
  type Draft,
  type Parameter,
  type Run,
} from "../../cypher/workbench";
import DatabaseTools from "./DatabaseTools.vue";
import RetrievalView from "./RetrievalView.vue";
import ParameterSets from "./ParameterSets.vue";
import ResultDiff from "./ResultDiff.vue";
const props = defineProps<{
  book: Workbench;
  store: Workbench["selected"]["value"]["store"];
  workspace: string | undefined;
  schema: Schema;
  catalog: Schema;
  execute: Execute;
  tools: Tools | undefined;
  readOnly: boolean | undefined;
}>();
const page = defineModel<string>({ required: true });
const emit = defineEmits<{ submit: []; refresh: []; trace: [i: number] }>();
const { book, store } = props;
const { collections, runs } = book;
const issues = computed(() => conflicts(props.catalog, store.rows));
const message = ref(""),
  error = ref("");
const pages = [
  "Find",
  "Parameters",
  "Library",
  "Results",
  "Schema",
  "Manage",
  "Monitor",
  "Operations",
  "Retrieval",
];
const icons = [
  "manage_search",
  "tune",
  "folder_open",
  "difference",
  "account_tree",
  "build",
  "monitor_heart",
  "receipt_long",
  "radar",
];
const collection = ref(book.selected.value.name.value);
const all = ref(false);
const params = ref<Parameter[]>([]);
const left = ref(1),
  right = ref(0);
const diff = computed(() =>
  runs.value[left.value] && runs.value[right.value]
    ? compare(runs.value[left.value]!.rows, runs.value[right.value]!.rows)
    : null,
);
const visible = ref(true);
const label = ref(""),
  field = ref(""),
  id = ref(""),
  text = ref(""),
  ask = ref("");
const kind = ref<Parameter["type"]>("String");
const fields = computed(
  () => props.schema.labels.find((e) => e.name === label.value)?.properties,
);
const search = ref("");
const controller = new AbortController();
const thinking = ref(false);
async function suggest() {
  if (!props.tools?.suggestCypher || thinking.value) return;
  const question = ask.value;
  error.value = "";
  thinking.value = true;
  try {
    const query = await props.tools.suggestCypher(
      question,
      props.schema,
      controller.signal,
    );
    if (!query.trim()) throw Error("No statement returned");
    if (
      !controller.signal.aborted &&
      page.value === "Find" &&
      ask.value === question
    ) {
      book.open({ name: "Suggestion", query, parameters: [] });
      close();
    }
  } catch (e) {
    error.value = String(e);
  } finally {
    thinking.value = false;
  }
}
onBeforeUnmount(() => controller.abort());
watch(label, () => (field.value = ""));
watch(field, (key) => {
  kind.value =
    scalarType(
      props.schema.labels.find((e) => e.name === label.value)?.types?.[key],
    ) ?? "String";
});
function attempt(fn: () => void) {
  error.value = "";
  message.value = "";
  try {
    fn();
  } catch (e) {
    error.value = String(e);
  }
}
watch(
  page,
  () =>
    attempt(() => {
      if (page.value === "Parameters") {
        const draft = book.draft();
        params.value = names(draft.query).map(
          (key) =>
            draft.parameters.find((p) => p.key === key) ?? {
              key,
              type: "String",
              text: "",
            },
        );
      }
      if (page.value === "Library") book.list();
    }),
  { immediate: true },
);
function close() {
  page.value = "";
}
function apply(d: Draft, run: boolean) {
  store.query = d.query;
  store.parameters = d.parameters;
  close();
  if (run) emit("submit");
}
function find(distribution = false) {
  attempt(() => {
    const parameters: Parameter[] = [];
    let query: string;
    if (id.value && !distribution) {
      parameters.push({ key: "id", type: "Integer", text: id.value });
      query = "MATCH (n) WHERE id(n) = $id RETURN n";
    } else {
      query = pageQuery(label.value, field.value, "", distribution);
      if (field.value && !distribution)
        parameters.push({ key: "value", type: kind.value, text: text.value });
    }
    bind(parameters, query);
    apply({ name: "Search", parameters, query }, true);
  });
}
function restore(run: Run, row?: number) {
  book.restore(run, row);
  close();
}
function trace(i: number) {
  emit("trace", i);
  close();
}
async function upload(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > collectionBytes) {
    error.value = "Collection exceeds 1 MiB";
    return;
  }
  try {
    const data = await f.text();
    if (!controller.signal.aborted) {
      book.load(data);
      close();
    }
  } catch (e) {
    error.value = String(e);
  }
}
function save() {
  attempt(() => {
    if (
      collections.value.includes(collection.value) &&
      !confirm("Replace saved collection?")
    )
      return;
    book.save(collection.value, all.value);
    message.value = "Saved locally";
  });
}
</script>
<template>
  <q-dialog v-model="visible" @hide="close">
    <q-card class="cn-lab">
      <div class="cn-lab-nav">
        <button
          v-for="(p, i) in pages"
          :key="p"
          :aria-pressed="page === p"
          @click="page = p"
        >
          <q-icon :name="icons[i]" size="18px" /> {{ p }}
        </button>
      </div>
      <section class="cn-lab-body">
        <div class="cn-lab-head">
          <h2>{{ page }}</h2>
          <q-btn
            flat
            round
            dense
            icon="close"
            aria-label="Close tools"
            @click="close"
          />
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-if="message" role="status">{{ message }}</p>
        <template v-if="page === 'Parameters'">
          <pre>{{ store.query }}</pre>
          <p v-if="!params.length">Use $name in a statement to bind a value.</p>
          <div class="cn-lab-row" v-for="p in params" :key="p.key">
            <b>${{ p.key }}</b>
            <select v-model="p.type" :aria-label="p.key + ' type'">
              <option v-for="t in types" :key="t">{{ t }}</option>
            </select>
            <input
              v-model="p.text"
              :aria-label="'$' + p.key"
              :placeholder="p.type === 'Vector' ? '[0.2, 0.8]' : p.type"
            />
          </div>
          <ParameterSets
            v-if="workspace"
            :workspace="workspace"
            :query="store.query"
            v-model="params"
          />
          <div class="cn-lab-row">
            <button
              @click="
                attempt(() => {
                  bind(params, store.query);
                  store.parameters = params;
                  close();
                })
              "
            >
              Apply
            </button>
            <button
              class="primary"
              @click="
                attempt(() => {
                  bind(params, store.query);
                  apply({ ...book.draft(), parameters: params }, true);
                })
              "
            >
              Apply and run
            </button>
          </div>
        </template>
        <template v-else-if="page === 'Library'">
          <p>
            Save queries and parameter values on this device. Exclude sensitive
            data. Opening a collection never runs its statements.
          </p>
          <div class="cn-lab-row">
            <input
              v-model.trim="collection"
              aria-label="Collection name"
            /><label><input type="checkbox" v-model="all" /> All tabs</label>
            <button class="primary" :disabled="!workspace" @click="save">
              Save collection
            </button>
          </div>
          <div class="cn-lab-row" v-for="name in collections" :key="name">
            <b>{{ name }}</b>
            <button
              @click="
                attempt(() => {
                  book.load(book.read(name));
                  close();
                })
              "
            >
              Open
            </button>
            <button
              @click="
                attempt(() => {
                  if (
                    exportFile(
                      'queries.json',
                      book.read(name),
                      'application/json',
                    ) !== true
                  )
                    throw Error('Export failed');
                })
              "
            >
              Export
            </button>
            <button @click="attempt(() => book.remove(name))">Delete</button>
          </div>
          <h3>Import a collection</h3>
          <input type="file" accept=".json" @change="upload" />
        </template>
        <template v-else-if="page === 'Results'">
          <p v-if="!runs.length">
            Run a query to inspect its summary and compare results.
          </p>
          <template v-if="diff"
            ><div class="cn-lab-row">
              <label v-for="(name, i) in ['Before', 'After']" :key="name"
                >{{ name }}
                <select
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
                  <option v-for="(r, j) in runs" :key="j" :value="j">
                    {{ j + 1 }} · {{ r.name }} · {{ r.rows.length }} rows
                  </option>
                </select></label
              >
            </div>
            <details>
              <summary>
                +{{ diff.added.length }} added · −{{
                  diff.removed.length
                }}
                removed · {{ diff.unchanged }} unchanged
              </summary>
              <ResultDiff :diff="diff" /></details
          ></template>
          <div class="cn-lab-row" v-if="runs.length">
            <input
              type="search"
              v-model="search"
              placeholder="Filter runs"
            /><button @click="runs = []">Clear results history</button>
          </div>
          <article
            v-for="(r, i) in runs"
            :key="i"
            v-show="r.query.toLowerCase().includes(search.toLowerCase())"
          >
            <div class="cn-lab-row">
              <b
                >{{ i + 1 }} · {{ r.name }} ·
                {{ new Date(r.at).toLocaleTimeString() }}</b
              >
              <span
                >{{ r.rows.length }} rows · {{ r.ms }} ms
                {{ r.committed ? "· committed" : "" }}</span
              >
              <button @click="restore(r)">Open snapshot</button>
            </div>
            <code>{{ r.query }}</code>
            <details>
              <summary>Summary and parameters</summary>
              <pre>{{
                JSON.stringify(
                  { stats: r.stats, parameters: r.parameters },
                  null,
                  2,
                )
              }}</pre>
            </details>
          </article>
        </template>
        <template v-else-if="page === 'Find'">
          <h3>Ask the graph</h3>
          <p>
            Find Label where property is value · Show Label connected to Label ·
            Count Label
          </p>
          <div class="cn-lab-row">
            <input
              v-model="ask"
              aria-label="Search phrase"
              :placeholder="
                schema.labels.length
                  ? 'Count ' + schema.labels[0]!.name
                  : 'Count Label'
              "
              @keyup.enter="attempt(() => apply(phrase(ask, schema), false))"
            /><button @click="attempt(() => apply(phrase(ask, schema), false))">
              Preview Cypher
            </button>
          </div>
          <p v-if="tools?.suggestCypher">
            <button :disabled="!ask.trim() || thinking" @click="suggest">
              Ask host assistant
            </button>
            Send this question and the schema to the host for a draft in a new
            tab.
          </p>
          <h3>Find by ID</h3>
          <div class="cn-lab-row">
            <input
              v-model="id"
              aria-label="Node ID"
              placeholder="Node ID"
            /><button :disabled="!id" @click="find()">Find ID</button>
          </div>
          <h3>Browse by type</h3>
          <div class="cn-lab-row">
            <select v-model="label" aria-label="Find label">
              <option value="">All labels</option>
              <option v-for="e in schema.labels" :key="e.name">
                {{ e.name }}
              </option>
            </select>
            <input
              v-model="field"
              aria-label="Find property"
              list="cn-find-properties"
              placeholder="All properties"
            />
            <datalist id="cn-find-properties">
              <option v-for="f in fields" :key="f" :value="f" />
            </datalist>
          </div>
          <div v-if="field" class="cn-lab-row">
            <select v-model="kind">
              <option v-for="t in types" :key="t">{{ t }}</option></select
            ><input
              v-model="text"
              aria-label="Match value"
              placeholder="Exact value"
            />
          </div>
          <div class="cn-lab-row">
            <button v-if="field" @click="find(true)">Value distribution</button
            ><button
              class="primary"
              @click="
                id = '';
                find();
              "
            >
              Find nodes
            </button>
          </div>
        </template>
        <RetrievalView
          v-else-if="page === 'Retrieval'"
          :book="book"
          :store="store"
          :schema="schema"
          :tools="tools"
          :execute="execute"
          @apply="apply"
          @restore="restore"
          @trace="trace"
        />
        <template v-else>
          <details v-if="page === 'Schema' && issues.length" open>
            <summary>
              {{ issues.length }} type conflicts in the current result
            </summary>
            <p v-for="issue in issues" :key="issue">{{ issue }}</p>
          </details>
          <DatabaseTools
            :page="page"
            :schema="catalog"
            :tools="tools"
            :execute="execute"
            :read-only="readOnly"
            :workspace="workspace"
            @apply="apply"
            @refresh="emit('refresh')"
          />
        </template>
      </section>
    </q-card>
  </q-dialog>
</template>
<style src="../../css/workbench.css"></style>
