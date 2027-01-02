import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectPlan } from "../src/cypher/plan.ts";

// Access paths come from the operator, even if a field happens to be named hnsw.
test("read embedded estimates, hints, strategies and join branches", () => {
  const plan = inspectPlan({
    profile: true,
    text: [
      "Cost: 123 | Estimated rows: 0 | Est. time: 0.1ms",
      "Hint: test",
      "",
      "CartesianProduct",
      "  Project(hnsw)",
      "    IndexScan(n:L ON hnsw(name))",
      '  TextIndexScan(t:L(body), text_match "hnsw")',
      "  VectorTopK(vector_similarity k=5, strategy: HnswScan(v))",
      "  VectorTopK(vector_similarity k=3, strategy: BruteForce)",
      "",
      "Review filter",
    ].join("\n"),
  });
  assert.deepEqual(plan.notes, ["Review filter", "Hint: test"]);
  assert.deepEqual([plan.rows, plan.time, plan.cost], [0, 0.1, 123]);
  assert.deepEqual(
    plan.steps.map((s) => s.access),
    [
      undefined,
      undefined,
      "Graph index",
      "Full-text index",
      "HNSW",
      "Exact scan",
    ],
  );
  assert.deepEqual(
    plan.steps.map((s) => s.depth),
    [0, 1, 2, 1, 1, 1],
  );
  assert.deepEqual(
    plan.steps.filter((s) => s.branch).map((s) => s.name),
    ["CartesianProduct", "Project"],
  );
});

// The protobuf estimate has more precision than the rounded display header.
test("use full precision and preserve explicit zero in structured plans", () => {
  const inspected = inspectPlan({
    profile: false,
    text: "",
    tree: {
      operator: "Limit",
      estimatedRows: 0.25,
      details: {
        explain: "Cost: 0 | Estimated rows: 0 | Est. time: 0.0ms\n\nLimit",
        suggestions: "Try an index",
      },
      children: [
        { operator: "NodeScan", estimatedRows: 0, children: [], details: {} },
      ],
    },
  });
  assert.equal(inspected.rows, 0.25);
  assert.equal(inspected.steps[1]?.rows, 0);
  assert.deepEqual(inspected.notes, ["Try an index"]);
  assert.equal(
    inspectPlan({ text: "NodeScan(n)", profile: false }).rows,
    undefined,
  );
});
