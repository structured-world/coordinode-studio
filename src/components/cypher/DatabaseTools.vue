<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from "vue";
import type { Execute } from "../../graph/graph";
import RecordTable from "./RecordTable.vue";
import type { Schema } from "../../cypher/schema";
import type { Draft } from "../../cypher/workbench";
import type { Tools, RecordView, Inspection } from "../../services/tools";
const props = defineProps<{
  page: string;
  tools: Tools | undefined;
  schema: Schema;
  execute: Execute;
  readOnly: boolean | undefined;
  workspace: string | undefined;
}>();
const emit = defineEmits<{
  apply: [draft: Draft, run: boolean];
  refresh: [];
}>();
const reports: Record<string, string> = {
  Storage: "MATCH (n) RETURN count(n) AS nodes",
  Relationships:
    "MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS edges ORDER BY edges DESC",
  Sessions: "SHOW SESSIONS",
  "Change streams": "SHOW CHANGE STREAMS",
  Triggers: "SHOW TRIGGERS",
  Transactions: "SHOW TRANSACTIONS",
  Namespaces: "SHOW NAMESPACES",
  "Query stats": "CALL db.advisor.queryStats()",
  "Slow queries": "CALL db.advisor.slowQueries()",
  Advice: "CALL db.advisor.suggestions()",
  "Index copies": "CALL db.indexCopies()",
  "Index builds": "CALL db.indexBuilds()",
  "Index checks": "CALL db.indexChecks()",
  Topology:
    "MATCH (a)-[r]->(b) UNWIND labels(a) AS source UNWIND labels(b) AS target RETURN source, type(r) AS relation, target, count(*) AS links ORDER BY links DESC LIMIT 200",
};
const title = ref(""),
  error = ref(""),
  pending = ref(false);
const rows = ref<RecordView[]>([]);
const filter = ref("");
const attached = ref("");
function transactions(session: string) {
  report("Transactions");
  attached.value = session;
}
const filtered = computed(() =>
  attached.value
    ? rows.value.filter((row) => row.session === attached.value)
    : rows.value,
);
let controller: AbortController | undefined;
async function show(
  name: string,
  run: (s: AbortSignal) => Promise<RecordView[]>,
) {
  controller?.abort();
  const { signal } = (controller = new AbortController());
  error.value = "";
  rows.value = [];
  filter.value = "";
  attached.value = "";
  title.value = name;
  pending.value = true;
  try {
    const data = await run(signal);
    if (!signal.aborted) rows.value = data;
  } catch (e) {
    if (!signal.aborted) error.value = String(e);
  } finally {
    if (!signal.aborted) pending.value = false;
  }
}
onBeforeUnmount(() => controller?.abort());
function report(name: string) {
  const fn = props.tools?.reports[name as Inspection];
  if (fn) return show(name, fn);
  const query = reports[name];
  if (query)
    return show(name, async (signal) =>
      (await props.execute(query, signal)).rows.map((r) => r.fields),
    );
}
const name = ref(""),
  label = ref(""),
  field = ref(""),
  action = ref("Create index"),
  metric = ref("cosine"),
  condition = ref("UNIQUE"),
  scope = ref(""),
  role = ref("reader");
const commands = [
  "Create index",
  "Vector index",
  "Text index",
  "Drop index",
  "Drop vector index",
  "Drop text index",
  "Schema mode",
  "Create namespace",
  "Drop namespace",
  "Create constraint",
  "Drop constraint",
  "Node type",
  "Edge type",
  "Create role",
  "Drop role",
  "Grant privilege",
  "Revoke privilege",
  "Assign role",
  "Unassign role",
];
const subject = ref(""),
  issuer = ref("");
const membership = computed(() =>
  ["Assign role", "Unassign role"].includes(action.value),
);
const privilege = computed(() => action.value.endsWith("privilege"));
const mode = ref("VALIDATED");
const dimensions = ref("");
const language = ref("");
const singleName = computed(
  () =>
    action.value.startsWith("Drop") ||
    action.value.endsWith("type") ||
    action.value.endsWith("namespace") ||
    action.value === "Schema mode",
);
const statement = computed(() => {
  // CoordiNode DDL preserves backticks as part of the stored name.
  const n = name.value,
    l = label.value,
    f = field.value;
  const required = privilege.value
    ? [n, l, scope.value]
    : action.value.endsWith("role")
      ? [n, l]
      : singleName.value
        ? [n]
        : [n, l, f];
  if (!required.every((value) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)))
    return "";
  if (membership.value) {
    if (
      ![subject.value, issuer.value].every(
        (v) => v.trim() && !/['\\\r\n]/.test(v),
      )
    )
      return "";
    const grant = action.value === "Assign role";
    return (
      (grant ? "GRANT" : "REVOKE") +
      " ROLE " +
      n +
      " IN NAMESPACE " +
      l +
      (grant ? " TO" : " FROM") +
      " PRINCIPAL '" +
      subject.value +
      "' IN '" +
      issuer.value +
      "'"
    );
  }
  switch (action.value) {
    case "Schema mode":
      return "ALTER LABEL " + n + " SET SCHEMA " + mode.value;
    case "Create namespace":
      return "CREATE NAMESPACE " + n;
    case "Drop namespace":
      return "DROP NAMESPACE " + n;
    case "Drop vector index":
      return "DROP VECTOR INDEX " + n;
    case "Drop text index":
      return "DROP TEXT INDEX " + n;
    case "Vector index": {
      if (dimensions.value && !/^[1-9]\d*$/.test(dimensions.value)) return "";
      const size = dimensions.value ? ", dimensions: " + dimensions.value : "";
      return (
        "CREATE VECTOR INDEX " +
        n +
        " ON :" +
        l +
        "(" +
        f +
        ') OPTIONS {metric: "' +
        metric.value +
        '"' +
        size +
        "}"
      );
    }
    case "Text index": {
      if (language.value && !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(language.value))
        return "";
      return (
        "CREATE TEXT INDEX " +
        n +
        " ON :" +
        l +
        "(" +
        f +
        ")" +
        (language.value ? ' LANGUAGE "' + language.value + '"' : "")
      );
    }
    case "Drop index":
      return "DROP INDEX " + n;
    case "Drop constraint":
      return "DROP CONSTRAINT " + n;
    case "Node type":
      return "CREATE NODE TYPE " + n;
    case "Edge type":
      return "CREATE EDGE TYPE " + n;
    case "Create role":
      return "CREATE ROLE " + n + " IN NAMESPACE " + l;
    case "Drop role":
      return "DROP ROLE " + n + " IN NAMESPACE " + l;
    case "Grant privilege":
      return (
        "GRANT " +
        role.value +
        " ON NAMESPACE " +
        scope.value +
        " TO ROLE " +
        n +
        " IN NAMESPACE " +
        l
      );
    case "Revoke privilege":
      return (
        "REVOKE " +
        role.value +
        " ON NAMESPACE " +
        scope.value +
        " FROM ROLE " +
        n +
        " IN NAMESPACE " +
        l
      );
    case "Create constraint":
      return (
        "CREATE CONSTRAINT " +
        n +
        " FOR (n:" +
        l +
        ") REQUIRE n." +
        f +
        " IS " +
        condition.value
      );
    default:
      return "CREATE INDEX " + n + " ON :" + l + "(" + f + ")";
  }
});
function prepare(query: string) {
  emit("apply", { name: action.value, query, parameters: [] }, false);
}
const target = ref("");
const monitoring = [
  "Cluster",
  "Health",
  "Activity",
  "Storage",
  "Relationships",
  "Sessions",
  "Change streams",
  "Triggers",
  "Transactions",
  "Namespaces",
  "Query stats",
  "Slow queries",
  "Advice",
];
function repairs() {
  const load = props.tools?.repairs;
  if (load) void show("Build repairs", (s) => load(BigInt(target.value), s));
}
async function index(
  op: "Check" | "Reindex" | "Cancel build" | "Cancel check",
) {
  const fn = props.tools?.index;
  if (!fn || !confirm(op + " " + target.value + "?")) return;
  const value = target.value;
  await show(op, async (s) => [await fn(op, value, s)]);
}
const types = computed(() => [
  ...props.schema.labels.map((l) => ({ ...l, kind: "Node" })),
  ...props.schema.relationships.map((l) => ({ ...l, kind: "Edge" })),
]);
const storageKey = computed(
  () => "coordinode-browser/" + props.workspace + "/schema",
);
const baseline = ref<string[]>();
function shape() {
  return types.value.flatMap((e) => [
    e.kind + " " + e.name + (e.revision ? " @" + e.revision : ""),
    ...e.properties.map(
      (p) => e.kind + " " + e.name + "." + p + " " + (e.types?.[p] ?? ""),
    ),
  ]);
}
function save() {
  try {
    const snapshot = shape();
    localStorage.setItem(storageKey.value, JSON.stringify(snapshot));
    baseline.value = snapshot;
  } catch (e) {
    error.value = String(e);
  }
}
const changes = computed(() => {
  const old = new Set(baseline.value),
    now = new Set(shape());
  return [
    ...[...now].filter((v) => !old.has(v)).map((v) => "+ " + v),
    ...[...old].filter((v) => !now.has(v)).map((v) => "− " + v),
  ];
});
const operation = ref<string>();
watch(
  () => props.page,
  () => {
    controller?.abort();
    title.value = "";
    error.value = "";
    pending.value = false;
    rows.value = [];
    try {
      if (props.page === "Schema" && props.workspace) {
        const saved = localStorage.getItem(storageKey.value);
        if (saved) baseline.value = JSON.parse(saved);
      }
      if (props.page === "Operations")
        operation.value = props.tools?.pending?.();
    } catch (e) {
      error.value = String(e);
    }
  },
  { immediate: true },
);
async function resolve(exclude: boolean) {
  const fn = props.tools?.resolve;
  if (
    !fn ||
    (exclude &&
      !confirm(
        "Prevent a pending operation from committing if still undecided?",
      ))
  )
    return;
  await show("Operation", async (signal) => [
    { outcome: await fn(exclude, signal) },
  ]);
  operation.value = props.tools?.pending?.();
}
</script>
<template>
  <template v-if="page === 'Schema'">
    <div class="cn-lab-row">
      <button @click="emit('refresh')">Refresh schema</button
      ><button @click="report('Topology')">Draw type links</button
      ><button :disabled="!workspace" @click="save">Save baseline</button>
    </div>
    <details v-if="baseline">
      <summary>{{ changes.length }} schema differences since baseline</summary>
      <pre>{{ changes.join("\n") }}</pre>
    </details>
    <div class="cn-lab-row" v-for="e in types" :key="e.kind + e.name">
      <b>{{ e.kind }} · {{ e.name }}</b
      ><span v-if="e.revision">rev {{ e.revision }}</span
      ><span>{{ e.count }}</span
      ><code v-for="p in e.properties" :key="p"
        >{{ p }} {{ e.types?.[p] }}</code
      >
    </div>
  </template>
  <template v-else-if="page === 'Manage'">
    <div class="cn-lab-row">
      <button
        v-for="p in Object.keys(tools?.reports ?? {}).filter(
          (k) => !monitoring.includes(k),
        )"
        :key="p"
        @click="report(p)"
      >
        {{ p }}
      </button>
      <button @click="report('Index copies')">Index copies</button>
      <button v-if="!tools?.reports.Builds" @click="report('Index builds')">
        Index builds
      </button>
      <button v-if="!tools?.reports.Checks" @click="report('Index checks')">
        Index checks
      </button>
    </div>
    <div class="cn-lab-row" v-if="tools?.repairs">
      <input
        v-model.trim="target"
        aria-label="Index or operation"
        placeholder="Index name or operation ID"
      /><button :disabled="!/^\d+$/.test(target) || pending" @click="repairs">
        Build repairs
      </button>
    </div>
    <template v-if="!readOnly">
      <div class="cn-lab-row" v-if="tools?.index">
        <input
          v-if="!tools.repairs"
          v-model.trim="target"
          aria-label="Index or operation"
          placeholder="Index name or operation ID"
        /><button
          v-for="op in [
            'Check',
            'Reindex',
            'Cancel build',
            'Cancel check',
          ] as const"
          :key="op"
          :disabled="
            !target ||
            pending ||
            (op.startsWith('Cancel') && !/^\d+$/.test(target))
          "
          @click="index(op)"
        >
          {{ op }}
        </button>
      </div>
      <h3>Prepare a catalog change</h3>
      <div class="cn-lab-row">
        <select v-model="action" aria-label="Catalog action">
          <option v-for="c in commands" :key="c">{{ c }}</option>
        </select>
        <input
          v-model.trim="name"
          aria-label="Object name"
          placeholder="Name"
        />
        <template v-if="action.endsWith('role') || privilege">
          <input v-model.trim="label" placeholder="Role namespace" />
          <template v-if="privilege"
            ><input
              v-model.trim="scope"
              placeholder="Target namespace"
            /><select v-model="role">
              <option>reader</option>
              <option>writer</option>
              <option>admin</option>
            </select></template
          >
          <template v-if="membership"
            ><input v-model="subject" placeholder="Principal" /><input
              v-model="issuer"
              placeholder="Issuer"
          /></template>
        </template>
        <select
          v-else-if="action === 'Schema mode'"
          aria-label="Schema mode"
          v-model="mode"
        >
          <option>STRICT</option>
          <option>VALIDATED</option>
          <option>FLEXIBLE</option>
        </select>
        <template v-else-if="!singleName">
          <input
            v-model.trim="label"
            list="catalog-labels"
            aria-label="Target label"
            placeholder="Label"
          /><datalist id="catalog-labels">
            <option v-for="e in schema.labels" :key="e.name">
              {{ e.name }}
            </option>
          </datalist>
          <input
            v-model.trim="field"
            placeholder="Property"
            aria-label="Target property"
          />
          <input
            v-if="action === 'Text index'"
            v-model.trim="language"
            aria-label="Text language"
            placeholder="Language (optional)"
          />
          <input
            v-if="action === 'Vector index'"
            v-model.trim="dimensions"
            aria-label="Vector dimensions"
            placeholder="Dimensions (optional)"
            inputmode="numeric"
          />
          <select
            v-if="action === 'Vector index'"
            aria-label="Index metric"
            v-model="metric"
          >
            <option>cosine</option>
            <option>l2</option>
            <option>dot</option>
          </select>
          <select v-if="action === 'Create constraint'" v-model="condition">
            <option>UNIQUE</option>
            <option>NOT NULL</option>
            <option>NODE KEY</option>
            <option>TYPED STRING</option>
            <option>TYPED INTEGER</option>
          </select></template
        >
      </div>
      <pre v-if="statement">{{ statement }}</pre>
      <p v-else>
        Fill all names with letters, digits and underscores. Start with a letter
        or underscore.
      </p>
      <button
        class="primary"
        :disabled="!statement"
        @click="prepare(statement)"
      >
        Review in editor
      </button>
    </template></template
  >
  <template v-else-if="page === 'Monitor'">
    <div class="cn-lab-row">
      <button
        v-for="p in monitoring.filter(
          (k) => reports[k] || tools?.reports[k as Inspection],
        )"
        :key="p"
        @click="report(p)"
      >
        {{ p }}
      </button>
    </div>
    <p v-if="title === 'Storage'">
      Counts reflect the current database. Disk usage and fan-out are estimates
      when available.
    </p>
    <p v-if="title === 'Activity'">
      The last 100 RPC outcomes in this connection. The host owns the durable
      audit log.
    </p>
  </template>
  <template v-else
    ><p v-if="!tools?.resolve">
      This connection has no operation recovery service. Verify uncertain writes
      against the database before retrying.
    </p>
    <template v-else
      ><p v-if="!operation">No pending operation for this connection.</p>
      <template v-else>
        <pre>{{ operation }}</pre>
        <button @click="resolve(false)" :disabled="pending">
          Check outcome
        </button>
        <button v-if="!readOnly" @click="resolve(true)" :disabled="pending">
          Exclude if undecided
        </button></template
      ></template
    ></template
  >
  <p v-if="error" role="alert">{{ error }}</p>
  <h3 v-if="title">{{ title }}</h3>
  <p v-if="title === 'Indexes'">
    Definition state is separate from index serving health.
  </p>
  <p v-if="title === 'Sessions'">
    Select a session to see transactions attached on this member.
  </p>
  <p v-if="attached">
    Session {{ attached }}
    <button @click="attached = ''">All transactions</button>
  </p>
  <p v-if="pending">Loading…</p>
  <p v-else-if="title && !error && !rows.length">No records returned.</p>
  <div v-else-if="title === 'Topology'" class="topology">
    <div v-for="(r, i) in rows" :key="i">
      <b>{{ r.source }}</b><span>{{ r.relation }} · {{ r.links }} →</span
      ><b>{{ r.target }}</b>
    </div>
  </div>
  <RecordTable
    v-else-if="rows.length"
    :title="title"
    :rows="filtered"
    v-model:filter="filter"
    @transactions="transactions"
    @target="target = $event"
  />
</template>
