import { test } from "node:test";
import assert from "node:assert/strict";
import { createPinia } from "pinia";
import { useExplorer } from "../src/stores/explorer.ts";
import { joinRankings, rankChange } from "../src/cypher/ranking.ts";
import { pageQuery } from "../src/cypher/workbench.ts";
import type { Row } from "../src/graph/graph.ts";

function node(n: string, score = "0"): Row {
  return { fields: { n, "n.__label__": "Document", score }, paths: {} };
}
// Textual IDs must retain precision. Multiple paths to n do not make multiple sources.
test("join ranks by destination and retain every path including reverse hops", () => {
  const a = "9007199254740992",
    b = "9007199254740993";
  const path = node(b, "-1");
  path.fields.a = "7";
  path.paths.p = {
    nodes: ["7", b],
    rels: [{ source: b, target: "7", edgeType: "FROM" }],
  };
  const hits = joinRankings(
    [node(a), node(b, "-1")],
    [path, path, node("9", "null")],
  );
  assert.deepEqual(hits.map(rankChange), ["Vector only", "↑ 1", "Hybrid only"]);
  assert.equal(hits[0]!.vector, 0);
  assert.equal(hits[1]!.hybrid, -1);
  assert.equal(hits[2]!.hybrid, undefined);
  assert.deepEqual(
    hits[1]!.traces?.map((t) => [t.side, t.rank, t.paths]),
    [
      ["vector", 2, []],
      ["hybrid", 1, ["7 ← FROM " + b]],
      ["hybrid", 2, ["7 ← FROM " + b]],
    ],
  );
});

// A failed or repeated page must leave the graph, selected node and cursor intact.
test("append Find pages atomically and stop at exhaustion", async () => {
  const { store, dispose } = useExplorer(createPinia(), "pages");
  const result = (start: number, length: number) => ({
    committed: false,
    rows: Array.from({ length }, (_, i) => node(String(start + i))),
  });
  store.query = pageQuery("Document", "name", "");
  store.parameters = [{ key: "value", type: "String", text: "A" }];
  await store.run(async () => result(1, 50));
  const first = store.rows;
  store.selected = "1";
  store.parameters[0]!.text = "B";
  assert.equal(store.page, undefined);
  store.parameters[0]!.text = "A";
  await store.append(async () => {
    throw Error("offline");
  });
  assert.match(store.error, /offline/);
  await store.append(async () => result(50, 50));
  assert.match(store.error, /advance/);
  assert.equal(store.rows, first);
  await store.append(async (sql, _, params) => {
    assert.equal(sql, pageQuery("Document", "name", "50"));
    assert.deepEqual(params?.value?.value, {
      oneofKind: "stringValue",
      stringValue: "A",
    });
    return result(51, 50);
  });
  assert.equal(store.selected, "1");
  assert.equal(first.length, 50);
  assert.equal(store.items.length, 100);
  assert.equal(store.page, pageQuery("Document", "name", "100"));
  await store.append(async () => result(101, 0));
  assert.equal(store.page, undefined);
  assert.equal(store.rows.length, 100);
  assert.equal(store.error, "");
  dispose();
});

// A node reached through an expansion can become part of the next Find page.
test("collapse keeps a node that now belongs to the loaded result", async () => {
  const { store, dispose } = useExplorer(createPinia(), "overlap");
  store.query = pageQuery("Document", "", "");
  await store.run(async () => ({
    rows: Array.from({ length: 50 }, (_, i) => node(String(i + 1))),
    committed: false,
  }));
  await store.run(
    async () => ({ rows: [node("51"), node("52")], committed: false }),
    undefined,
    { root: "1", query: "MATCH (n) RETURN n" },
  );
  await store.append(async () => ({ rows: [node("51")], committed: false }));
  store.collapse();
  assert.equal(store.rows.length, 51);
  assert.equal(store.items.length, 51);
  assert.equal(store.items.at(-1)?.id, "51");
  dispose();
});

// A late result must not repopulate a closed workspace.
test("discard an appended page after disposal", async () => {
  const { store, dispose } = useExplorer(createPinia(), "disposal");
  store.query = pageQuery("Document", "", "");
  await store.run(async () => ({
    rows: Array.from({ length: 50 }, (_, i) => node(String(i + 1))),
    committed: false,
  }));
  const loaded = Promise.withResolvers<{ rows: Row[]; committed: boolean }>();
  const pending = store.append(() => loaded.promise);
  dispose();
  loaded.resolve({ rows: [node("51")], committed: false });
  await pending;
  assert.equal(store.rows.length, 0);
});
