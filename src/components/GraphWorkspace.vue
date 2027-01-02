<script setup lang="ts">
import { QBtn, QIcon, QSpinner, exportFile } from "quasar";
import StyleBar from "./graph/StyleBar.vue";
import GraphToolbar from "./graph/GraphToolbar.vue";
import GraphSelection from "./graph/GraphSelection.vue";
import ClusterComparison from "./graph/ClusterComparison.vue";
import { csv } from "../utils/csv";
import {
  groups,
  caption,
  colors,
  typeKey,
  type Appearance,
} from "../graph/appearance";
import {
  computed,
  reactive,
  onMounted,
  onBeforeUnmount,
  ref,
  watch,
  nextTick,
  defineAsyncComponent,
} from "vue";
import type cytoscape from "cytoscape";
import { createCanvas, arrange, font, type LayoutName } from "../graph/canvas";
import { useResultTable } from "../composables/useResultTable";
import type { useLiveSchema } from "../composables/useLiveSchema";
import { withObserved } from "../cypher/schema";
import type { Workbench } from "../composables/useWorkbench";
import { risk, names } from "../cypher/workbench";
import QueryTools from "./cypher/QueryTools.vue";
import type { Tools } from "../services/tools";
import {
  links,
  nodes,
  displayKind,
  displayProperty,
  project,
  type Row,
  type Item,
  type Execute,
  type Explain,
  type Direction,
  neighbors,
  shortestPath,
} from "../graph/graph";
import type { Editor } from "../graph/properties";
import PropertyEditor from "./editing/PropertyEditor.vue";
import SchemaExplorer from "./cypher/SchemaExplorer.vue";
import QueryWorkspace from "./cypher/QueryWorkspace.vue";
import ResultWorkspace from "./ResultWorkspace.vue";
import MutationDialog from "./editing/MutationDialog.vue";
import { projectScene, type Lens } from "../graph/scene";
import { cluster, unpack } from "../graph/centroids";
import PatternBuilder from "./cypher/PatternBuilder.vue";
import type { Pattern } from "../cypher/pattern";
import type { LoadSchema } from "../cypher/schema";
const SpatialView = defineAsyncComponent(
  () => import("./graph/SpatialView.vue"),
);
const spatial = ref<InstanceType<typeof SpatialView>>();
const dimension = ref<"2D" | "3D">("2D");
const radius = ref(42);
const clustered = ref(0);
const comparison = ref<string[][]>([]);
function compareClusters() {
  const groups =
    dimension.value === "3D"
      ? spatial.value?.clusters()
      : cy.nodes(".aggregate").map((n) => n.data("members") as string[]);
  if (groups && groups.length > 1)
    comparison.value = groups.sort((a, b) => b.length - a.length);
}
function zoomGroup(ids: string[]) {
  comparison.value = [];
  if (dimension.value === "3D") {
    spatial.value?.zoomTo(ids);
    return;
  }
  const members = new Set(ids);
  const group = cy.nodes().filter((n) => members.has(n.id()));
  unpack(cy);
  cy.fit(group, 70);
  regroup();
}
const builder = ref(false);
const patternForm = ref<Pattern>({
  mode: "links",
  start: "",
  end: "",
  first: "",
  second: "",
  via: "",
  field: "",
  property: "",
  condition: "present",
  value: "",
  limit: 25,
  direction: "out",
});
const prepared = ref<{ query: string; lens: Lens }>();
const lens = ref<Lens>({ mode: "stored" });
const logical = ref(true);
function applyPattern(form: Pattern, query: string, rule: Lens, run: boolean) {
  patternForm.value = form;
  prepared.value = { query, lens: rule };
  store.query = query;
  builder.value = false;
  if (run) submit();
}
const toolsView = ref("");
const codeEditor = ref<InstanceType<typeof QueryWorkspace>>();
const resultView = ref<InstanceType<typeof ResultWorkspace>>();
async function submit() {
  if (store.busy) return;
  const action = risk(store.query);
  if (props.readOnly && (action === "write" || action === "destructive")) {
    store.error = "Read-only workspace";
    return;
  }
  if (
    action === "destructive" &&
    !window.confirm(
      "Run this potentially destructive statement?\n" + store.query,
    )
  )
    return;
  const required = names(store.query);
  if (required.some((k) => !store.parameters.some((p) => p.key === k))) {
    toolsView.value = "Parameters";
    return;
  }
  const draft = props.book.draft(props.tab);
  lens.value =
    prepared.value?.query === store.query
      ? prepared.value.lens
      : { mode: "stored" };
  logical.value = true;
  await store.run(props.execute, props.explain);
  if (
    store.error &&
    (action === "write" || action === "destructive") &&
    props.tools?.pending
  ) {
    try {
      if (props.tools.pending())
        store.error += " · Check Database / Operations before retrying.";
    } catch {
      store.error +=
        " · Storage unavailable. Verify the write before retrying.";
    }
  }
  if (!store.error && store.ms !== undefined)
    props.book.remember({
      ...draft,
      rows: store.rows,
      ms: store.ms,
      stats: store.stats,
      committed: store.committed,
      plan: store.plan,
      next: store.lastRequest?.next,
      at: Date.now(),
    });
}
function sample(query: string) {
  store.query = query;
  submit();
}
const mutation = ref<"create" | "edge" | "connect">();
function mutated(row: Row) {
  if (mutation.value === "create") {
    lens.value = { mode: "stored" };
    store.clear();
    store.rows = [row];
    store.items = project([row]);
    store.selected = store.items[0]!.id;
  } else {
    if (mutation.value === "connect") {
      logical.value = false;
      store.selected = project([row]).find((i) => i.source)?.id ?? "";
    }
    saved(row);
  }
  mutation.value = undefined;
  if (store.committed) void refresh();
  store.committed = true;
}
const props = defineProps<{
  book: Workbench;
  catalog: ReturnType<typeof useLiveSchema>;
  tab: Workbench["tabs"]["value"][number];
  tools?: Tools | undefined;
  readOnly?: boolean | undefined;
  execute: Execute;
  explain?: Explain | undefined;
  workspace?: string | undefined;
  source: string;
  editor?: Editor | undefined;
  schema?: LoadSchema | undefined;
}>();
const editing = ref(false);
function saved(row: Row) {
  store.items = project([row], store.items);
  store.error = "";
  editing.value = false;
}
const store = props.tab.store;
const page = computed(() => store.page);
async function append() {
  const submitted = await store.append(props.execute);
  if (submitted && store.ms !== undefined)
    props.book.remember({
      ...submitted,
      name: props.tab.name.value,
      rows: store.rows,
      ms: store.ms,
      stats: store.stats,
      committed: false,
      at: Date.now(),
      next: store.lastRequest?.next,
    });
}
async function more() {
  if (!page.value || store.busy) return;
  store.query = page.value;
  await submit();
}
const items = computed(() =>
  logical.value
    ? projectScene(store.items, lens.value, store.rows)
    : store.items,
);
const vertices = computed(() => items.value.filter((i) => !i.source));
const colorField = ref("");
const facet = ref<string>();
const focus = ref("");
const trail = ref<string[]>([]);
const step = ref(-1);
const nodeFields = computed(() =>
  [...new Set(vertices.value.flatMap((n) => Object.keys(n.props)))].sort(),
);
const hasColorField = computed(
  () => !!colorField.value && nodeFields.value.includes(colorField.value),
);
function category(i: Item) {
  if (!colorField.value) return displayKind(i);
  return Object.hasOwn(i.props, colorField.value)
    ? displayProperty(i, colorField.value)
    : undefined;
}
const facets = computed(() => {
  const counts = new Map<string, number>();
  const typeColors = new Map<string, string>();
  for (const n of vertices.value) {
    const key = category(n);
    if (key === undefined) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (n.nodeType?.property === colorField.value)
      typeColors.set(key, styles.get(typeKey(n))!.color);
  }
  return new Map(
    [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, count], i) => [
        k,
        { count, color: typeColors.get(k) ?? colors[i % colors.length]! },
      ]),
  );
});
watch(colorField, () => {
  facet.value = undefined;
});
const neighborsInView = computed(() =>
  items.value.filter(
    (e) =>
      e.source && (e.source === store.selected || e.target === store.selected),
  ),
);
const neighborhood = computed(() => {
  const ids = new Set([focus.value]);
  if (focus.value)
    for (const e of items.value)
      if (e.source && (e.source === focus.value || e.target === focus.value)) {
        ids.add(e.source);
        ids.add(e.target!);
        ids.add(e.id);
      }
  return ids;
});
const registry = computed(() => new Map(items.value.map((i) => [i.id, i])));
const shown = computed(() => {
  const ids = new Set(vertices.value.filter(visible).map((v) => v.id));
  for (const e of items.value)
    if (e.source && visible(e) && ids.has(e.source) && ids.has(e.target!))
      ids.add(e.id);
  return ids;
});
const visibleItems = computed(() =>
  items.value.filter((i) => shown.value.has(i.id)),
);
const graphCounts = computed(() => {
  const total = vertices.value.length;
  const edges = items.value.length - total;
  const filtered = visibleItems.value.length !== items.value.length;
  const nodes = filtered
    ? visibleItems.value.filter((i) => !i.source).length
    : total;
  const count = (n: number, all: number, noun: string) =>
    (filtered ? n + " of " : "") + all + " " + noun + (all === 1 ? "" : "s");
  return (
    count(nodes, total, "node") +
    " · " +
    count(visibleItems.value.length - nodes, edges, "edge")
  );
});
const grid = useResultTable(() => store.rows);
const { columns, shownRows } = grid;
const itemTitle = (id: string) => title(registry.value.get(id)!);
function inspect(id: string) {
  store.view = "graph";
  choose(id);
}
function trace(i: number) {
  const row = store.rows[i];
  if (!row) return;
  logical.value = false;
  clearFilters();
  store.pathIds = project([row]).map((item) => item.id);
  store.sourceRow = i + 1;
  store.view = "graph";
  nextTick(fit);
}
function showPhysical(id: string) {
  logical.value = false;
  choose(id);
}
function clearFilters() {
  hidden.clear();
  muted.clear();
  facet.value = undefined;
  focus.value = "";
}
watch(logical, () => {
  clearFilters();
  trail.value = [];
  step.value = -1;
  if (!registry.value.has(store.selected)) store.selected = "";
});
const storage = (key: string) =>
  "coordinode-browser/" + props.workspace + "/" + key;
const notice = ref("");
const muted = reactive(new Set<string>());
const hidden = reactive(new Set<string>());
const pinned = reactive(new Map<string, cytoscape.Position>());
const savedPositions = new Map<string, cytoscape.Position>();
function saveLayout() {
  try {
    const positions = vertices.value.map(
      (n) => [n.id, { ...cy.getElementById(n.id).position() }] as const,
    );
    localStorage.setItem(
      storage("view"),
      JSON.stringify({
        layout: layoutName.value,
        colorField: colorField.value,
        radius: radius.value,
        positions,
        pins: [...pinned.keys()],
        styles: [...styles],
      }),
    );
    savedPositions.clear();
    for (const [id, p] of positions) savedPositions.set(id, p);
    notice.value = "Layout saved";
  } catch {
    store.error = "Cannot store this layout in the browser";
  }
}
function restore() {
  if (!props.workspace) return;
  try {
    const view = localStorage.getItem(storage("view"));
    if (!view) return;
    const {
      layout,
      positions,
      pins,
      styles: settings,
      colorField: field,
      radius: distance,
    } = JSON.parse(view);
    if (typeof field === "string") colorField.value = field;
    if ([0, 24, 42, 68, 100].includes(distance)) radius.value = distance;
    layoutName.value = layout;
    for (const [key, style] of settings) styles.set(key, style);
    for (const [id, p] of positions) savedPositions.set(id, p);
    for (const id of pins)
      if (savedPositions.has(id)) pinned.set(id, savedPositions.get(id)!);
  } catch {
    store.error = "Cannot restore saved preferences";
  }
}
function pin(id: string) {
  const node = cy.getElementById(id);
  if (pinned.delete(id)) node.unlock();
  else {
    pinned.set(id, { ...node.position() });
    node.lock();
  }
  node.toggleClass("pinned", pinned.has(id));
}
function toggleType(key: string) {
  if (!muted.delete(key)) muted.add(key);
  choose("");
}
function visible(item: Item) {
  return (
    !hidden.has(item.id) &&
    !muted.has(typeKey(item)) &&
    (!focus.value || neighborhood.value.has(item.id)) &&
    (item.source !== undefined ||
      facet.value === undefined ||
      category(item) === facet.value)
  );
}
let pendingFrame = 0;
function regroup() {
  if (pendingFrame || !cy) return;
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = 0;
    if (dimension.value === "3D" || store.view !== "graph") return;
    clustered.value = cluster(cy, items.value, shown.value, radius.value);
  });
}
function applyVisibility() {
  cy.batch(() => {
    for (const item of items.value)
      cy.getElementById(item.id).toggleClass(
        "concealed",
        !shown.value.has(item.id),
      );
    cy.elements().removeClass("route");
    for (const id of store.pathIds) cy.getElementById(id).addClass("route");
  });
  regroup();
}
watch([shown, radius, pinned, () => store.pathIds], () => {
  if (cy) applyVisibility();
});
watch(
  () => store.busy,
  (busy) => {
    if (busy && !store.items.length) {
      clearFilters();
      trail.value = [];
      step.value = -1;
      resultView.value?.reset();
      notice.value = "";
    }
  },
);
watch(
  () => store.committed,
  (yes) => {
    if (yes) void refresh();
  },
);
const filter = ref("");
watch(
  () => store.busy,
  (busy) => {
    if (busy && !store.items.length) filter.value = "";
  },
);
const layoutName = ref<LayoutName>("auto");
const types = computed(() => groups(items.value));
const styles = reactive(new Map<string, Appearance>());
const originals = new Map<string, Appearance>();
function reset(key: string) {
  styles.set(key, { ...originals.get(key)! });
}
watch(
  types,
  (list) => {
    // Keep distinct colors even when labels first appeared in separate queries.
    const nodeColors = new Map<string, number>();
    const linkColors = new Map<string, number>();
    for (const [key, style] of styles) {
      const usage = key.startsWith("edge:") ? linkColors : nodeColors;
      usage.set(style.color, (usage.get(style.color) ?? 0) + 1);
    }
    for (const group of list) {
      if (!originals.has(group.key)) {
        let color = "#435c71";
        if (!group.edge || group.derived) {
          const usage = group.edge ? linkColors : nodeColors;
          color = colors.reduce((a, b) =>
            (usage.get(a) ?? 0) <= (usage.get(b) ?? 0) ? a : b,
          );
          if (!styles.has(group.key))
            usage.set(color, (usage.get(color) ?? 0) + 1);
        }
        originals.set(group.key, {
          caption: "auto",
          size: group.edge ? 2 : 42,
          color,
        });
        if (!styles.has(group.key)) reset(group.key);
      }
    }
  },
  { flush: "sync", immediate: true },
);
const styleFor = (i: Item) => {
  const style = styles.get(typeKey(i))!;
  if (i.source || !hasColorField.value) return style;
  const key = category(i);
  return {
    ...style,
    color: key === undefined ? "#75868f" : facets.value.get(key)!.color,
  };
};
const title = (i: Item) => caption(i, styleFor(i).caption) || i.caption;
const indexItems = computed(() => {
  const needle = filter.value.trim().toLowerCase();
  return visibleItems.value.filter(
    (i) =>
      !needle ||
      [i.id, i.kind, displayKind(i), i.caption, ...Object.values(i.props)].some(
        (s) => s.toLowerCase().includes(needle),
      ),
  );
});
function download() {
  const graph = store.view === "graph";
  if (graph && dimension.value === "3D") {
    void downloadSpatial("png");
    return;
  }
  const result = graph
    ? exportFile(
        "graph.png",
        cy.png({
          full: true,
          bg: "#ffffff",
          output: "blob",
          maxWidth: 4096,
          maxHeight: 4096,
        }),
      )
    : exportFile(
        "rows.json",
        JSON.stringify(store.rows, null, 2),
        "application/json",
      );
  if (result !== true) store.error = "Download failed";
}
async function downloadSpatial(format: "png" | "svg") {
  try {
    const data = await spatial.value?.snapshot(format);
    if (!data || exportFile("graph-3d." + format, data) !== true)
      throw Error("Download failed");
  } catch (e) {
    store.error = String(e);
  }
}
async function alternateExport() {
  try {
    if (store.view === "graph" && dimension.value === "3D") {
      void downloadSpatial("svg");
      return;
    }
    const result =
      store.view === "graph"
        ? (await import("../utils/export")).saveSvg(cy)
        : exportFile(
            "rows.csv",
            csv(columns.value, shownRows.value),
            "text/csv;charset=utf-8",
          );
    if (result !== true) store.error = "Download failed";
  } catch (e) {
    store.error = String(e);
  }
}
const showSchema = ref(!matchMedia("(max-width: 700px)").matches);
const focusGraph = ref(false);
const { refresh, loading, schemaError } = props.catalog;
const live = computed(() =>
  withObserved(props.catalog.catalog.value, store.items),
);
const canvas = ref<HTMLElement>();
let cy: cytoscape.Core;
let observer: ResizeObserver;
const selected = computed(() => registry.value.get(store.selected));
function fit() {
  if (dimension.value === "3D") {
    spatial.value?.fit();
    return;
  }
  unpack(cy);
  if (!cy.nodes(":visible").length) return;
  cy.resize().fit(cy.elements(":visible"), 55);
  if (cy.zoom() > 1.4)
    cy.zoom({
      level: 1.4,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  regroup();
}
function layout() {
  if (dimension.value === "3D") {
    spatial.value?.layout();
    return;
  }
  arrange(cy, layoutName.value);
  fit();
}
function zoom(factor: number) {
  if (dimension.value === "3D") {
    spatial.value?.zoom(factor);
    return;
  }
  cy.zoom({
    level: cy.zoom() * factor,
    renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
  });
}
function choose(id: string, record = true) {
  if (id && record && trail.value[step.value] !== id) {
    trail.value = [...trail.value.slice(0, step.value + 1), id].slice(-50);
    step.value = trail.value.length - 1;
  }
  if (store.selected !== id) editing.value = false;
  store.selected = id;
  cy.elements().unselect();
  cy.getElementById(id).select();
  regroup();
}
function travel(by: number) {
  step.value += by;
  const id = trail.value[step.value]!;
  if (!shown.value.has(id)) clearFilters();
  choose(id, false);
}
watch(items, () => {
  trail.value = trail.value.filter((id) => registry.value.has(id));
  step.value = Math.min(step.value, trail.value.length - 1);
  if (focus.value && !registry.value.has(focus.value)) focus.value = "";
});
const direction = ref<Direction>("both");
const edgeType = ref("");
const destination = ref("");
function expand(id: string, path = false) {
  if (store.busy) return;
  if (path && lens.value.mode !== "stored") logical.value = false;
  if (focus.value || facet.value !== undefined) clearFilters();
  choose(id);
  void store.run(props.execute, props.explain, {
    root: id,
    path,
    query: path
      ? shortestPath(id, destination.value, direction.value, edgeType.value)
      : neighbors(id, direction.value, edgeType.value),
  });
}
const measure = document.createElement("canvas").getContext("2d")!;
measure.font = "600 13px " + font;
function appearance(item: Item) {
  const { caption: mode, color, size } = styleFor(item);
  const raw = caption(item, mode);
  let text = raw.slice(0, 64).replace(/\s+/g, " ");
  const chars = Array.from(text);
  const max = item.source ? 118 : 190;
  while (chars.length && measure.measureText(text).width > max) {
    chars.pop();
    text = chars.join("") + "…";
  }
  return {
    color,
    size,
    text,
    virtual: !!item.via,
  };
}
function paint() {
  cy.batch(() => {
    for (const item of items.value)
      cy.getElementById(item.id).data(appearance(item));
  });
  spatial.value?.invalidate();
  regroup();
}
watch([styles, colorField], () => {
  if (cy) paint();
});
function draw() {
  if (dimension.value === "3D") return;
  unpack(cy);
  const same =
    cy.elements().length === items.value.length &&
    items.value.every((i) => cy.getElementById(i.id).length);
  if (same) {
    paint();
    choose(store.selected);
    applyVisibility();
    return;
  }
  cy.elements().remove();
  cy.add(
    items.value.map((item) => ({ data: { ...item, ...appearance(item) } })),
  );
  applyVisibility();
  for (const [id, p] of pinned) {
    const node = cy.getElementById(id);
    if (node.length) node.position(p).lock().addClass("pinned");
  }
  choose(store.selected);
  if (
    vertices.value.length &&
    vertices.value.every((n) => savedPositions.has(n.id))
  ) {
    cy.nodes().positions((n) => savedPositions.get(n.id())!);
    fit();
  } else layout();
}
onMounted(() => {
  restore();
  cy = createCanvas(canvas.value!);
  if (store.items.length) nextTick(draw);
  cy.on("tap", (e) => {
    if (e.target === cy) {
      choose("");
      return;
    }
    if (e.target.hasClass("aggregate")) {
      const members = e.target.data("members") as string[] | undefined;
      if (members) zoomGroup(members);
      else zoom(1.8);
      return;
    }
    choose(e.target.id());
  });
  cy.on("dbltap", "node", (e) => {
    if (!e.target.hasClass("aggregate")) expand(e.target.id());
  });
  cy.on("zoom dragfree", regroup);
  observer = new ResizeObserver(() => {
    if (canvas.value?.clientWidth) fit();
  });
  observer.observe(canvas.value!);
});
watch(dimension, async () => {
  clustered.value = 0;
  await nextTick();
  if (dimension.value === "2D") {
    draw();
    fit();
  }
});
watch(items, async () => {
  comparison.value = [];
  await nextTick();
  if (store.view === "graph") draw();
});
watch(
  () => store.view,
  async () => {
    await nextTick();
    if (store.view === "graph") {
      draw();
      fit();
    }
  },
);
onBeforeUnmount(() => {
  cancelAnimationFrame(pendingFrame);
  observer.disconnect();
  cy.destroy();
  props.tab.dispose();
});
</script>
<template>
  <section
    class="cn-browser"
    :class="{ 'focus-graph': focusGraph && store.view === 'graph' }"
  >
    <header>
      <q-icon name="hub" size="24px" /> <strong>CoordiNode Studio</strong
      ><span>{{ source }}</span>
      <q-btn
        flat
        dense
        no-caps
        icon="manage_search"
        label="Find"
        @click="toolsView = 'Find'"
      />
      <q-btn
        flat
        dense
        no-caps
        icon="storage"
        label="Database"
        @click="toolsView = 'Schema'"
      />
      <q-btn
        flat
        no-caps
        dense
        icon="polyline"
        label="Build query"
        :disable="store.busy"
        @click="builder = true"
      />
      <q-btn
        v-if="editor"
        flat
        no-caps
        dense
        icon="add"
        label="New node"
        :disable="store.busy"
        @click="mutation = 'create'"
      />
      <slot />
    </header>
    <slot
      name="tabs"
      :show="(page: string) => (toolsView = page)"
      :format="() => codeEditor?.format()"
      :count="names(store.query).length"
    />
    <QueryTools
      v-if="toolsView"
      v-model="toolsView"
      :schema="live"
      :catalog="catalog.catalog.value"
      :execute="execute"
      :tools="tools"
      :book="book"
      :store="store"
      :read-only="readOnly"
      :workspace="workspace"
      @submit="submit"
      @refresh="refresh"
      @trace="trace"
    />
    <PatternBuilder
      v-if="builder"
      :initial="patternForm"
      :schema="live"
      @close="builder = false"
      @apply="applyPattern"
    />
    <MutationDialog
      v-if="mutation && editor"
      :execute="execute"
      :schema="live"
      :edge="mutation === 'edge' ? selected! : null"
      :start="mutation === 'connect' ? selected : undefined"
      :vertices="vertices"
      @close="mutation = undefined"
      @saved="mutated"
    />
    <QueryWorkspace
      ref="codeEditor"
      :book="book"
      :store="store"
      :live="live"
      :explain="!!explain"
      @run="submit"
    />
    <div v-if="store.error" role="alert">{{ store.error }}</div>
    <div class="cn-tabs">
      <q-btn
        v-if="schema"
        dense
        flat
        icon="account_tree"
        aria-label="Toggle schema"
        :aria-expanded="showSchema"
        @click="showSchema = !showSchema"
      />
      <button
        v-for="tab in store.plan
          ? ['graph', 'facts', 'table', 'raw', 'plan']
          : ['graph', 'facts', 'table', 'raw']"
        :key="tab"
        :aria-pressed="store.view === tab"
        @click="store.view = tab"
      >
        {{ tab }}
      </button>
      <span>{{ graphCounts }}</span>
      <button v-if="page" :disabled="store.busy" @click="more">
        Next 50 →
      </button>
      <button
        v-if="page"
        :disabled="store.busy"
        @click="append"
        title="Keep the current graph and load the next page"
      >
        Append 50
      </button>
      <span class="group-info" v-if="clustered && store.view === 'graph'"
        >{{ clustered }} {{ clustered === 1 ? "cluster" : "clusters" }}</span
      >
      <strong v-if="store.committed" class="commit"
        ><q-icon name="check_circle" /><span>Write committed</span></strong
      >
      <span v-if="store.committed && store.rows.length"
        >Statement output may include deleted data</span
      >
      <span v-if="store.ms !== undefined" class="metrics"
        >{{ store.rows.length }}
        {{ store.rows.length === 1 ? "row" : "rows" }} · {{ store.ms }} ms</span
      >
      <a
        v-if="
          store.view === 'graph'
            ? store.items.length
            : store.rows.length && store.view !== 'facts'
        "
        href="#"
        class="export"
        @click.prevent="download"
        ><q-icon name="file_download" />Export
        {{ store.view === "graph" ? "PNG" : "JSON" }}</a
      >
      <a
        v-if="
          store.view === 'graph'
            ? store.items.length
            : store.rows.length && store.view !== 'facts'
        "
        href="#"
        class="export-alt"
        @click.prevent="alternateExport"
        >{{ store.view === "graph" ? "SVG" : "CSV" }}</a
      >
    </div>
    <div class="cn-work">
      <SchemaExplorer
        v-if="schema"
        :execute="execute"
        v-show="showSchema"
        :schema="live"
        :loading="loading"
        :error="schemaError"
        @refresh="refresh"
        @query="store.query = $event"
      />
      <pre v-if="store.view === 'raw'" class="cn-table" style="padding: 16px">{{
        JSON.stringify({ stats: store.stats, rows: store.rows }, null, 2)
      }}</pre>
      <div v-show="store.view === 'graph'" class="cn-stage">
        <ClusterComparison
          v-if="comparison.length"
          :groups="comparison"
          :registry="registry"
          :visible="visibleItems"
          :color="(item) => styles.get(typeKey(item))!.color"
          @close="comparison = []"
          @zoom="zoomGroup"
        />
        <div class="view-controls" v-if="items.length">
          <div class="seg">
            <button
              v-for="d in ['2D', '3D'] as const"
              :key="d"
              :aria-pressed="dimension === d"
              @click="dimension = d"
            >
              {{ d }}
            </button>
          </div>
          <select
            aria-label="Group close nodes"
            title="Screen distance for grouping"
            v-model="radius"
          >
            <option :value="0">No clusters</option>
            <option :value="24">Tight · 24 px</option>
            <option :value="42">Auto clusters</option>
            <option :value="68">Wide · 68 px</option>
            <option :value="100">Wide · 100 px</option>
          </select>
          <button v-if="clustered > 1" @click="compareClusters">
            Compare clusters
          </button>
          <select v-model="colorField" aria-label="Color by">
            <option value="">Color by label</option>
            <option v-for="field in nodeFields" :key="field" :value="field">
              Color · {{ field }}
            </option>
          </select>
          <button
            v-if="lens.mode !== 'stored'"
            class="toggle"
            @click="logical = !logical"
          >
            {{ logical ? "Show stored graph" : "Show derived links" }}
          </button>
        </div>
        <div v-if="colorField && facets.size" class="facets">
          <button
            v-for="[key, f] in facets"
            :key="key"
            :aria-pressed="facet === key"
            @click="
              facet = facet === key ? undefined : key;
              choose('');
            "
          >
            <i :style="{ background: f.color }" />{{ key }} · {{ f.count }}
          </button>
        </div>
        <StyleBar
          v-if="types.length"
          :types="types"
          :styles="styles"
          :muted="muted"
          @toggle="toggleType"
          @reset="reset"
        />
        <div class="viewport">
          <div
            ref="canvas"
            class="cn-canvas"
            :style="{ visibility: dimension === '3D' ? 'hidden' : 'visible' }"
          />
          <SpatialView
            v-if="dimension === '3D' && items.length"
            ref="spatial"
            :items="items"
            :selected="store.selected"
            :radius="radius"
            :shown="shown"
            :pinned="pinned"
            :style-of="appearance"
            :route="store.pathIds"
            @choose="choose"
            @expand="expand"
            @clusters="clustered = $event"
            @error="
              store.error = $event;
              dimension = '2D';
            "
          />
        </div>
        <div class="graph-actions">
          <q-btn
            v-if="store.expansions.length"
            dense
            flat
            no-caps
            icon="undo"
            label="Collapse"
            :disable="store.busy"
            @click="store.collapse()"
          />
          <q-btn
            v-if="hidden.size || muted.size || focus || facet !== undefined"
            dense
            flat
            no-caps
            icon="visibility"
            label="Show all"
            @click="
              clearFilters();
              fit();
            "
          />
          <q-btn
            v-if="store.items.length && workspace && dimension === '2D'"
            dense
            flat
            icon="save"
            aria-label="Save layout"
            title="Save layout and styles"
            @click="saveLayout"
          />
          <span v-if="notice" role="status">{{ notice }}</span>
          <button
            v-if="store.sourceRow"
            title="Clear source highlight"
            @click="
              store.pathIds = [];
              store.sourceRow = undefined;
            "
          >
            Source · row {{ store.sourceRow }} ×
          </button>
          <span v-else-if="store.pathIds.length" role="status"
            >Shortest path · {{ (store.pathIds.length - 1) / 2 }} hops</span
          >
        </div>
        <div v-if="!store.items.length" class="cn-empty welcome">
          <q-spinner v-if="store.busy" /><template v-else>
            <svg
              width="180"
              height="86"
              aria-hidden="true"
              viewBox="0 0 180 86"
            >
              <path
                d="M25 51L85 30L123 68L157 20L85 30"
                fill="none"
                stroke="#90afbb"
                stroke-width="2"
              />
              <circle fill="#4267bd" cx="25" cy="51" r="11" />
              <circle fill="#00796e" cx="85" cy="30" r="21" />
              <circle fill="#c66136" cx="123" cy="68" r="12" />
              <circle fill="#4267bd" cx="157" cy="20" r="8" />
            </svg>
            <h2>
              {{
                store.ms === undefined
                  ? "Explore your graph"
                  : "No graph elements in this result"
              }}
            </h2>
            <p>Start with a sample or build a pattern from the schema.</p>
            <q-btn
              unelevated
              no-caps
              color="teal-8"
              label="Explore connections"
              @click="sample(links)"
            />
            <q-btn
              outline
              no-caps
              color="teal-8"
              label="Sample nodes"
              @click="sample(nodes)"
            />
          </template>
        </div>
        <GraphToolbar
          :dimension="dimension"
          v-model:layout-name="layoutName"
          v-model:focus-graph="focusGraph"
          @zoom="zoom"
          @fit="fit"
          @layout="layout"
        />
      </div>
      <ResultWorkspace
        ref="resultView"
        :store="store"
        :grid="grid"
        :items="visibleItems"
        :registry="registry"
        :item-title="itemTitle"
        @clear-filters="clearFilters"
        @inspect="inspect"
      />
      <aside v-if="store.view === 'graph'">
        <template v-if="selected">
          <div class="trail">
            <q-btn
              dense
              flat
              icon="arrow_back"
              aria-label="Previous selection"
              :disable="step <= 0"
              @click="travel(-1)"
            />
            <q-btn
              dense
              flat
              icon="arrow_forward"
              aria-label="Next selection"
              :disable="step >= trail.length - 1"
              @click="travel(1)"
            />
            <span>{{
              selected.via
                ? "Derived link"
                : selected.source
                  ? "Relationship"
                  : "Node"
            }}</span>
            <q-btn
              flat
              dense
              icon="close"
              aria-label="Close properties"
              style="float: right"
              @click="choose('')"
            />
          </div>
          <small :title="selected.kind">{{ displayKind(selected) }}</small>
          <h2>{{ title(selected) }}</h2>
          <code>{{
            selected.source
              ? selected.source + " → " + selected.target
              : selected.id
          }}</code>
          <div class="item-actions">
            <q-btn
              v-if="editor && selected.source && !selected.via"
              flat
              dense
              no-caps
              icon="edit"
              label="Edit relationship"
              @click="mutation = 'edge'"
            />
            <q-btn
              dense
              flat
              no-caps
              label="Inspect source record"
              v-if="selected.via"
              @click="showPhysical(selected.via)"
            />
            <q-btn
              dense
              flat
              no-caps
              icon="link"
              v-if="editor && !selected.source && vertices.length > 1"
              label="Connect"
              :disable="store.busy"
              @click="mutation = 'connect'"
            />
            <q-btn
              dense
              flat
              no-caps
              icon="filter_center_focus"
              v-if="!selected.source"
              :label="focus === selected.id ? 'Clear focus' : 'Isolate'"
              @click="
                focus = focus === selected.id ? '' : selected.id;
                nextTick(fit);
              "
            />
            <q-btn
              flat
              no-caps
              dense
              v-if="!selected.source"
              icon="push_pin"
              :label="pinned.has(selected.id) ? 'Unpin' : 'Pin'"
              @click="pin(selected.id)"
            />
            <q-btn
              flat
              no-caps
              dense
              icon="visibility_off"
              label="Hide"
              @click="
                hidden.add(selected.id);
                choose('');
              "
            />
          </div>
          <GraphSelection
            :selected="selected"
            :neighbors-in-view="neighborsInView"
            :vertices="vertices"
            :title="title"
            :item-title="itemTitle"
            :live="live"
            :busy="store.busy"
            v-model:direction="direction"
            v-model:edge-type="edgeType"
            v-model:destination="destination"
            @navigate="
              clearFilters();
              choose($event);
            "
            @expand="expand"
          >
            <q-btn
              v-if="editor && !selected.source"
              class="q-mb-sm q-mr-sm"
              unelevated
              color="teal-8"
              no-caps
              icon="edit"
              label="Edit properties"
              :disable="store.busy"
              @click="editing = true"
            />
            <PropertyEditor
              v-if="editor && editing && !selected.source"
              :editor="editor"
              :id="selected.id"
              @close="editing = false"
              @saved="saved"
            />
          </GraphSelection>
        </template>
        <template v-else>
          <small>Result index</small>
          <input
            v-if="store.items.length"
            type="search"
            v-model="filter"
            placeholder="Find by name, type or value"
            aria-label="Search results"
          />
          <p v-if="store.items.length && !indexItems.length">
            No matching elements
          </p>
          <p v-if="!vertices.length">
            Select a node or relationship to inspect its properties.
          </p>
          <button v-for="v in indexItems" :key="v.id" @click="choose(v.id)">
            <q-icon
              :name="v.source ? 'trending_flat' : 'lens'"
              :size="v.source ? '19px' : '11px'"
              :style="{ color: styleFor(v).color }"
            /><span>{{ title(v) }}</span>
            <em
              v-if="
                v.source ||
                (title(v) !== displayKind(v) &&
                  !title(v).startsWith(displayKind(v) + ' '))
              "
              >{{
                v.source && title(v) === v.kind
                  ? v.source + " → " + v.target
                  : displayKind(v)
              }}</em
            >
          </button>
        </template>
      </aside>
    </div>
  </section>
</template>
<style scoped src="../css/graph-browser.css"></style>
<style>
.cn-history {
  width: min(440px, 90vw);
  padding: 14px;
  max-height: 45vh;
  color: #284354;
}
.cn-history button {
  display: block;
  width: 100%;
  text-align: left;
  padding: 12px 6px;
  background: white;
  border: none;
  border-top: 1px solid #e4eced;
  cursor: pointer;
  font: 13px/1.5 monospace;
  overflow-wrap: anywhere;
}
.cn-history button:hover {
  background: #edf7f6;
}
.cn-history strong {
  display: block;
  margin-bottom: 10px;
}
</style>
