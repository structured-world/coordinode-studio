import { defineStore, type Pinia } from "pinia";
import { bind, names, nextPage, type Parameter } from "../cypher/workbench";
import { computed, ref, shallowRef } from "vue";
import {
  project,
  nodes,
  type Explain,
  type Execute,
  type Row,
  type Item,
} from "../graph/graph";

// A host can mount several independent workspaces in one application.
export function useExplorer(host: Pinia, id: string) {
  const store = defineStore("coordinode-browser/" + id, explorer)(host);
  return {
    store,
    dispose() {
      store.clear();
      store.$dispose();
      delete host.state.value[store.$id];
    },
  };
}
function explorer() {
  const parameters = ref<Parameter[]>([]);
  const stats = shallowRef<Record<string, string>>({});
  const lastRequest = shallowRef<{
    query: string;
    parameters: Parameter[];
    next: string | undefined;
  }>();
  const page = computed(() => {
    const submitted = lastRequest.value;
    if (!submitted?.next || query.value !== submitted.query) return;
    for (const key of names(submitted.query)) {
      const original = submitted.parameters.find((p) => p.key === key);
      const current = parameters.value.find((p) => p.key === key);
      if (
        !original ||
        original.type !== current?.type ||
        original.text !== current.text
      )
        return;
    }
    return submitted.next;
  });
  const query = ref(nodes),
    items = shallowRef<Item[]>([]),
    rows = shallowRef<Row[]>([]),
    selected = ref(""),
    busy = ref(false),
    error = ref(""),
    ms = ref<number>(),
    view = ref("graph");
  let request: AbortController | undefined;
  const committed = ref(false);
  const history = ref<string[]>([]);
  const plan = ref<import("../cypher/plan").Plan>();
  const expansions = shallowRef<{ root: string; ids: Set<string> }[]>([]);
  const pathIds = shallowRef<string[]>([]);
  const sourceRow = ref<number>();
  function collapse() {
    const last = expansions.value.at(-1);
    if (!last || busy.value) return;
    // A user may have connected a newly expanded node after the expansion.
    items.value = items.value.filter(
      (i) =>
        !last.ids.has(i.id) &&
        !(i.source && (last.ids.has(i.source) || last.ids.has(i.target!))),
    );
    selected.value = last.root;
    expansions.value = expansions.value.slice(0, -1);
    pathIds.value = [];
    sourceRow.value = undefined;
    error.value = "";
  }
  function clear() {
    request?.abort();
    request = undefined;
    busy.value = false;
    items.value = [];
    rows.value = [];
    selected.value = "";
    error.value = "";
    ms.value = undefined;
    stats.value = {};
    lastRequest.value = undefined;
    committed.value = false;
    plan.value = undefined;
    expansions.value = [];
    pathIds.value = [];
    sourceRow.value = undefined;
    view.value = "graph";
  }
  async function append(execute: Execute) {
    const submitted = lastRequest.value;
    const sql = page.value;
    if (!submitted || !sql || busy.value) return;
    const controller = (request = new AbortController());
    busy.value = true;
    error.value = "";
    const start = performance.now();
    try {
      const result = await execute(
        sql,
        controller.signal,
        bind(submitted.parameters, sql),
      );
      if (controller.signal.aborted) return;
      let cursor = BigInt(rows.value.at(-1)!.fields.n!);
      for (const row of result.rows) {
        const id = row.fields.n;
        if (!id || !/^\d+$/.test(id) || BigInt(id) <= cursor)
          throw Error("The result did not advance in node ID order");
        cursor = BigInt(id);
      }
      const graph = project(result.rows, items.value);
      // A loaded Find row is now part of the base graph, even after collapse.
      if (expansions.value.length) {
        for (const expansion of expansions.value)
          for (const row of result.rows) expansion.ids.delete(row.fields.n!);
        expansions.value = expansions.value.filter((entry) => entry.ids.size);
      }
      items.value = graph;
      rows.value = rows.value.concat(result.rows);
      lastRequest.value = { ...submitted, next: nextPage(sql, result.rows) };
      ms.value = (ms.value ?? 0) + Math.round(performance.now() - start);
      stats.value = {
        ...result.stats,
        scope: "Last page",
        totalLoaded: String(rows.value.length),
      };
      return { query: submitted.query, parameters: submitted.parameters };
    } catch (e) {
      if (!controller.signal.aborted) error.value = String(e);
    } finally {
      if (request === controller) busy.value = false;
    }
  }
  async function run(
    execute: Execute,
    explain?: Explain,
    expand?: { root: string; query: string; path?: boolean },
  ) {
    if (busy.value || (!expand && !query.value.trim())) return;
    if (!expand) clear();
    const controller = (request = new AbortController());
    busy.value = true;
    error.value = "";
    const start = performance.now();
    try {
      const statement = expand ? expand.query : query.value;
      if (!expand)
        history.value = [
          statement,
          ...history.value.filter((q) => q !== statement),
        ].slice(0, 30);
      // Keep the submitted values even if the draft changes while the request runs.
      const submitted = expand ? [] : parameters.value.map((p) => ({ ...p }));
      const bindings = expand ? {} : bind(submitted, statement);
      const prefix = /^\s*(EXPLAIN|PROFILE)\b\s*/i.exec(statement);
      const sql = statement.slice(prefix?.[0].length ?? 0);
      if (prefix) {
        if (!explain)
          throw Error("This connection does not provide query plans");
        let tree: import("../cypher/plan").Plan["tree"];
        const text = await explain(
          sql,
          controller.signal,
          bindings,
          (value) => {
            tree = value;
          },
        );
        if (controller.signal.aborted) return;
        const profile = prefix[1]!.toUpperCase() === "PROFILE";
        plan.value = { text, profile, tree };
        view.value = "plan";
        if (!profile) {
          ms.value = Math.round(performance.now() - start);
          return;
        }
      }
      const {
        rows: result,
        committed: wrote,
        executionMs,
        stats: summary,
      } = await execute(sql, controller.signal, bindings);
      if (controller.signal.aborted) return;
      committed.value = wrote;
      if (!expand && summary) stats.value = summary;
      const graph = project(result, expand ? items.value : []);
      if (expand) {
        const old = new Set(items.value.map((i) => i.id));
        const ids = new Set(
          graph.filter((i) => !old.has(i.id)).map((i) => i.id),
        );
        if (ids.size)
          expansions.value = [...expansions.value, { root: expand.root, ids }];
        pathIds.value = expand.path ? project(result).map((i) => i.id) : [];
        sourceRow.value = undefined;
      }
      if (!expand) {
        rows.value = result;
        lastRequest.value = {
          query: statement,
          parameters: submitted,
          next: nextPage(statement, result),
        };
      }
      items.value = graph;
      ms.value = Math.round(performance.now() - start);
      if (plan.value && !expand) {
        plan.value.executionMs = executionMs;
        plan.value.measuredRows = result.length;
      }
      view.value = prefix ? "plan" : graph.length ? "graph" : "table";
      if (expand && !result.length)
        error.value = expand.path
          ? "No path found within 10 hops."
          : "No adjacent relationships found.";
    } catch (e) {
      if (!controller.signal.aborted)
        error.value = e instanceof Error ? e.message : String(e);
    } finally {
      if (controller === request) busy.value = false;
    }
  }
  return {
    query,
    parameters,
    lastRequest,
    page,
    append,
    stats,
    items,
    rows,
    selected,
    busy,
    error,
    ms,
    view,
    clear,
    run,
    committed,
    history,
    plan,
    expansions,
    collapse,
    pathIds,
    sourceRow,
  };
}
