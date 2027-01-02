import { computed, ref, shallowRef, useId } from "vue";
import { getActivePinia } from "pinia";
import { useExplorer } from "../stores/explorer";
import { nodes, project } from "../graph/graph";
import { readDraft, type Draft, type Run } from "../cypher/workbench";
export const collectionBytes = 1024 * 1024;
function validateCount(n: number) {
  if (n < 1 || n > 30) throw Error("Expected 1 to 30 saved queries");
}
export function useWorkbench(workspace: () => string | undefined) {
  const owner = useId();
  const pinia = getActivePinia();
  if (!pinia) throw Error("Install Pinia before mounting GraphBrowser");
  const host = pinia;
  let serial = 0;
  function create(draft?: Draft) {
    const id = ++serial;
    const { store, dispose } = useExplorer(host, owner + "/" + id);
    store.query = draft ? draft.query : nodes;
    if (draft) store.parameters = readDraft(draft).parameters;
    return {
      id,
      name: ref(draft ? draft.name : "Query " + id),
      store,
      dispose,
    };
  }
  const tabs = shallowRef([create()]);
  const active = ref(tabs.value[0]!.id);
  const selected = computed(() =>
    tabs.value.find((t) => t.id === active.value)!,
  );
  const favorites = ref<string[]>([]);
  const favoriteKey = () => "coordinode-browser/" + workspace() + "/favorites";
  try {
    const saved = workspace() && localStorage.getItem(favoriteKey());
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (!Array.isArray(parsed) || parsed.some((s) => typeof s !== "string"))
        throw Error("Invalid favorites");
      favorites.value = parsed;
    }
  } catch {
    selected.value.store.error = "Cannot read favorites in this browser";
  }
  function toggleFavorite() {
    const { store } = selected.value;
    const q = store.query;
    const next = favorites.value.includes(q)
      ? favorites.value.filter((s) => s !== q)
      : [q, ...favorites.value];
    try {
      if (workspace())
        localStorage.setItem(favoriteKey(), JSON.stringify(next));
      favorites.value = next;
    } catch {
      store.error = "Cannot store favorites in this browser";
    }
  }
  const runs = shallowRef<Run[]>([]);
  function draft(t = selected.value): Draft {
    return readDraft({
      name: t.name.value,
      query: t.store.query,
      parameters: t.store.parameters,
    });
  }
  function open(d?: Draft) {
    const t = create(d);
    tabs.value = [...tabs.value, t];
    active.value = t.id;
    return t;
  }
  function close(id: number) {
    const t = tabs.value.find((t) => t.id === id);
    if (!t || t.store.busy || tabs.value.length < 2) return;
    tabs.value = tabs.value.filter((tab) => tab !== t);
    if (active.value === id) active.value = tabs.value.at(-1)!.id;
  }
  function restore(run: Run, row?: number) {
    const tab = open(run);
    const { store } = tab;
    store.items = project(run.rows);
    if (row !== undefined && run.rows[row]) {
      store.pathIds = project([run.rows[row]]).map((item) => item.id);
      store.sourceRow = row + 1;
    }
    store.lastRequest = {
      query: run.query,
      parameters: run.parameters,
      next: run.next,
    };
    store.rows = run.rows;
    store.stats = run.stats;
    store.committed = run.committed;
    store.ms = run.ms;
    store.plan = run.plan;
    store.view = run.plan ? "plan" : store.items.length ? "graph" : "table";
    return tab;
  }
  function remember(run: Run) {
    // Keep a bounded window without persisting result data to disk.
    let rows = 0;
    const next = [run];
    for (const r of runs.value) {
      rows += r.rows.length;
      if (rows > 2500 || next.length === 20) break;
      next.push(r);
    }
    runs.value = next;
  }
  const prefix = () => "coordinode-browser/" + workspace() + "/queries/";
  const collections = ref<string[]>([]);
  function list() {
    const names = [];
    if (workspace())
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix())) names.push(k.slice(prefix().length));
      }
    collections.value = names.sort();
  }
  function save(name: string, all: boolean) {
    if (!workspace() || !name.trim())
      throw Error("Choose a workspace and collection name");
    validateCount(all ? tabs.value.length : 1);
    const data = JSON.stringify(
      all ? tabs.value.map((t) => draft(t)) : [draft()],
    );
    if (new Blob([data]).size > collectionBytes)
      throw Error("Collection exceeds 1 MiB");
    localStorage.setItem(prefix() + name, data);
    list();
  }
  function load(data: string) {
    const parsed: unknown = JSON.parse(data);
    if (!Array.isArray(parsed)) throw Error("Expected a query collection");
    validateCount(parsed.length);
    const drafts = parsed.map(readDraft);
    for (const d of drafts) open(d);
  }
  function remove(name: string) {
    localStorage.removeItem(prefix() + name);
    list();
  }
  function read(name: string) {
    const s = localStorage.getItem(prefix() + name);
    if (!s) throw Error("Collection unavailable");
    return s;
  }
  return {
    tabs,
    active,
    selected,
    open,
    close,
    remember,
    restore,
    runs,
    draft,
    collections,
    save,
    read,
    remove,
    load,
    list,
    favorites,
    toggleFavorite,
  };
}
export type Workbench = ReturnType<typeof useWorkbench>;
