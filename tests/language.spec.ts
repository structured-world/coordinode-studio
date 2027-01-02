import { test, expect, type Page } from "@playwright/test";
import {
  DistanceMetric,
  HybridSearchRequest,
  HybridSearchResponse,
  VectorSearchRequest,
  VectorSearchResponse,
} from "../src/protos/coordinode/v1/query/vector.js";
import {
  ListLabelsResponse,
  ListEdgeTypesResponse,
} from "../src/protos/coordinode/v2/graph/schema.js";
import {
  ExecuteCypherRequest,
  ExecuteCypherResponse,
  ExplainCypherResponse,
} from "../src/protos/coordinode/v1/query/cypher.js";

test.use({ viewport: { width: 1280, height: 720 } });
test.beforeEach(async ({ page }) => {
  await page.goto("http://127.0.0.1:28181");
});

// Explicit completion must load the CoordiNode catalog in the packaged worker.
test("complete a dialect function, format and jump to a definition", async ({
  page,
}) => {
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("match (person) return rec");
  await code.press("End");
  await code.press("Control+Space");
  await expect(page.locator(".cm-tooltip-autocomplete")).toContainText(
    "recordVersion",
  );
  await code.fill("match (person) return recordVersion(person)");
  await code.press("Shift+Alt+f");
  await expect
    .poll(() => code.innerText())
    .toContain("MATCH (person)\nRETURN recordVersion(person)");
  await code.press("Control+End");
  await code.press("ArrowLeft");
  await code.press("F12");
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("person");
  await page.keyboard.type("renamed");
  await expect(code).toContainText("MATCH (renamed)");
});

// A local warning must disappear on a valid dialect statement without any server.
test("report an unbound name and accept a CoordiNode command", async ({
  page,
}) => {
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("MATCH (n) RETURN badName");
  await expect(code.locator(".cm-lintRange-warning")).toHaveText("badName");
  await code.fill("show sessions");
  await code.press("Shift+Alt+f");
  await expect(code).toHaveText("SHOW SESSIONS");
  await expect(code.locator(".cm-lintRange")).toHaveCount(0);
});

async function connectCatalog(page: Page) {
  function frame(flag: number, payload: Uint8Array) {
    const header = Buffer.alloc(5);
    header[0] = flag;
    header.writeUInt32BE(payload.length, 1);
    return Buffer.concat([header, payload]);
  }
  await page.route("**/catalog/**", async (route) => {
    const request = route.request();
    let message: Uint8Array;
    if (request.url().endsWith("/ListLabels")) {
      message = ListLabelsResponse.toBinary(
        ListLabelsResponse.create({
          labels: [
            { name: "Team", properties: [{ name: "order" }] },
            { name: "Job", properties: [{ name: "status" }] },
          ],
        }),
      );
    } else if (request.url().endsWith("/ListEdgeTypes")) {
      message = ListEdgeTypesResponse.toBinary(
        ListEdgeTypesResponse.create({ edgeTypes: [{ name: "LINK" }] }),
      );
    } else if (/\/(Vector|Hybrid)Search$/.test(request.url())) {
      const hybrid = request.url().endsWith("/HybridSearch");
      const payload = request.postDataBuffer()!.subarray(5);
      const { metric } = hybrid
        ? HybridSearchRequest.fromBinary(payload)
        : VectorSearchRequest.fromBinary(payload);
      const scores = [DistanceMetric.COSINE, DistanceMetric.DOT].includes(
        metric,
      )
        ? [0.9, 0.3]
        : [0.1, 0.7];
      const results = scores.map((distance, index) => ({
        node: { nodeId: BigInt(index + 1) },
        distance,
      }));
      message = hybrid
        ? HybridSearchResponse.toBinary(
            HybridSearchResponse.create({ results }),
          )
        : VectorSearchResponse.toBinary(
            VectorSearchResponse.create({ results }),
          );
    } else if (
      request.url().endsWith("/ExecuteCypher") &&
      ExecuteCypherRequest.fromBinary(
        request.postDataBuffer()!.subarray(5),
      ).query.includes("vector_similarity(")
    ) {
      message = ExecuteCypherResponse.toBinary(
        ExecuteCypherResponse.create({
          columns: ["n", "score"],
          rows: [0.9, 0.3].map((floatValue, index) => ({
            values: [
              { value: { oneofKind: "intValue", intValue: BigInt(index + 1) } },
              { value: { oneofKind: "floatValue", floatValue } },
            ],
          })),
        }),
      );
    } else if (request.url().endsWith("/ExplainCypher")) {
      message = ExplainCypherResponse.toBinary(
        ExplainCypherResponse.create({
          plan: {
            operator: "Limit",
            estimatedRows: 2,
            details: {
              cost: "23",
              estimated_time_ms: "0.1",
              suggestions: "Check filters",
            },
            children: [
              {
                operator: "CartesianProduct",
                children: [
                  {
                    operator: "IndexScan",
                    details: { index: "byOwner" },
                    estimatedRows: 21,
                  },
                  { operator: "TextIndexScan", estimatedRows: 9 },
                ],
              },
            ],
          },
        }),
      );
    } else {
      expect(request.url()).toMatch(/\/ExecuteCypher$/);
      const { query } = ExecuteCypherRequest.fromBinary(
        request.postDataBuffer()!.subarray(5),
      );
      const response = ExecuteCypherResponse.create(
        query === "CALL dbms.procedures()"
          ? {
              columns: ["name", "signature", "description"],
              rows: [
                {
                  values: [
                    "app.open",
                    "app.open() :: (ticket :: INTEGER, state :: STRING)",
                    "Open tickets",
                  ].map((stringValue) => ({
                    value: { oneofKind: "stringValue" as const, stringValue },
                  })),
                },
              ],
            }
          : query === "SHOW SESSIONS" || query === "SHOW TRANSACTIONS"
            ? {
                columns: [
                  "session",
                  query === "SHOW SESSIONS" ? "peer" : "txid",
                ],
                rows: [
                  ["session-1", "first"],
                  ["session-10", "other"],
                ].map((pair) => ({
                  values: pair.map((stringValue) => ({
                    value: { oneofKind: "stringValue" as const, stringValue },
                  })),
                })),
              }
            : query === "RETURN 1"
              ? {
                  stats: { executionTimeMs: 3n },
                  columns: ["value"],
                  rows: [
                    {
                      values: [
                        {
                          value: {
                            oneofKind: "intValue" as const,
                            intValue: 1n,
                          },
                        },
                      ],
                    },
                  ],
                }
              : query.includes(" = $value")
                ? {
                    columns: ["n"],
                    rows: Array.from({ length: 50 }, (_, index) => ({
                      values: [
                        {
                          value: {
                            oneofKind: "intValue" as const,
                            intValue: BigInt(index + 1),
                          },
                        },
                      ],
                    })),
                  }
                : {},
      );
      message = ExecuteCypherResponse.toBinary(response);
    }
    await route.fulfill({
      contentType: "application/grpc-web+proto",
      body: Buffer.concat([
        frame(0, message),
        frame(128, Buffer.from("grpc-status: 0\r\n")),
      ]),
    });
  });
  const ready = page.waitForResponse(
    (r) =>
      r.url().includes("/catalog/") &&
      r.url().endsWith("/ExecuteCypher") &&
      ExecuteCypherRequest.fromBinary(
        r.request().postDataBuffer()!.subarray(5),
      ).query.startsWith("MATCH"),
  );
  await page.getByLabel("Server URL").fill("http://127.0.0.1:28181/catalog");
  await ready;
}

// Both RPCs carry cosine similarity in distance. The closest hit must have
// the longest bar for both entry points, including a lower-is-closer metric.
test("rank bars follow the metric for server and Cypher results", async ({
  page,
}) => {
  await connectCatalog(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Retrieval");
  await page.getByLabel("Retrieval label").selectOption("Team");
  await page.getByLabel("Vector property").fill("vec");
  await page.getByLabel("Embedding").fill("[1,0]");
  await page.getByPlaceholder("Start node ID").fill("3");
  await page.getByLabel("Traversal", { exact: true }).selectOption("LINK");
  const ranks = page.getByLabel("Source rankings");
  async function check(caption: string, values: string[]) {
    await expect(ranks).toContainText(caption);
    for (const column of ["vector", "hybrid"]) {
      const bars = ranks.locator(".scale ." + column);
      await expect(bars).toHaveCount(2);
      expect(
        await bars.evaluateAll((elements) =>
          elements.map((bar) => (bar as HTMLElement).style.width),
        ),
      ).toEqual(["100%", "0%"]);
    }
    await expect(ranks.locator("td span[title]")).toHaveText(values);
  }
  const similarities = ["0.9", "0.9", "0.3", "0.3"];
  const distances = ["0.1", "0.1", "0.7", "0.7"];
  await click("Compare rankings");
  await check("Cosine similarity · higher is closer", similarities);
  await click("Compare Cypher results");
  await expect(ranks.getByText("Trace vector #1")).toBeVisible();
  await check("Cosine similarity · higher is closer", similarities);
  for (const [metric, caption, values] of [
    [DistanceMetric.L2, "Euclidean distance (L2) · lower is closer", distances],
    [DistanceMetric.DOT, "Dot product · higher is closer", similarities],
    [DistanceMetric.L1, "Manhattan distance (L1) · lower is closer", distances],
  ] as const) {
    await page
      .getByLabel("Distance metric")
      .selectOption({ label: DistanceMetric[metric] });
    await click("Compare rankings");
    await check(caption, values);
  }
});

// The menu must not cover the result controls after keyboard submission.
test("close completion when running a query", async ({ page }) => {
  await connectCatalog(page);
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("MATCH (n:Team) RETURN n");
  await code.press("End");
  await code.press("Control+Space");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  await code.press("Control+Enter");
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);
});

// The structured tree and the measured output are distinct even for short queries.
test("inspect server estimates and operator diagnostics", async ({ page }) => {
  await connectCatalog(page);
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("PROFILE RETURN 1");
  await code.press("Control+Enter");
  const plan = page.getByLabel("Execution plan");
  await expect(plan).toContainText("Measured execution");
  await expect(plan.locator(".metrics b")).toHaveText(["2", "1", "0.1", "3"]);
  await expect(plan).toContainText("Graph index");
  await expect(plan).toContainText("Full-text index");
  await expect(plan).toContainText("Check filters");
  await plan.getByText("Inspect potential costs", { exact: false }).click();
  await expect(plan.locator("li")).toHaveCount(1);
  await expect(plan.locator("li")).toContainText("CartesianProduct");
});

// Reuse a set across statements, then change namespace and verify local isolation.
test("load typed values without submitting or crossing workspaces", async ({
  page,
}) => {
  await connectCatalog(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("RETURN $a, $b");
  await code.press("Control+Enter");
  await page.getByLabel("a type", { exact: true }).selectOption("Integer");
  await page.getByLabel("$a", { exact: true }).fill("17");
  await page.getByText("Saved parameter sets").click();
  await page.getByLabel("Parameter set name").fill("Examples");
  await click("Save as set");
  await click("Close tools");
  await code.fill("RETURN $a AS x");
  await code.press("Control+Enter");
  await page.getByText("Saved parameter sets").click();
  await click("Load values");
  await expect(page.getByLabel("$a", { exact: true })).toHaveValue("17");
  await expect(page.getByLabel("a type", { exact: true })).toHaveValue(
    "Integer",
  );
  await click("Apply");
  await expect(code).toHaveText("RETURN $a AS x");
  await page.getByLabel("Namespace", { exact: true }).fill("other");
  await code.fill("RETURN $a");
  await code.press("Control+Enter");
  await expect(page.getByText("Saved parameter sets")).toHaveText(
    "Saved parameter sets (0)",
  );
});

// Loading a partial set keeps values and types already entered for the other fields.
test("merge saved parameters with the current form before validating", async ({
  page,
}) => {
  await connectCatalog(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("RETURN $a");
  await code.press("Control+Enter");
  await page.getByLabel("$a", { exact: true }).fill("saved");
  await page.getByText("Saved parameter sets").click();
  await page.getByLabel("Parameter set name").fill("Partial");
  await click("Save as set");
  await click("Close tools");
  await code.fill("RETURN $b, $a");
  await code.press("Control+Enter");
  const a = page.getByLabel("$a", { exact: true });
  const b = page.getByLabel("$b", { exact: true });
  await a.fill("local");
  await page.getByLabel("b type", { exact: true }).selectOption("Integer");
  await b.fill("invalid");
  await page.getByText("Saved parameter sets").click();
  await click("Load values");
  await expect(page.locator(".cn-lab [role=alert]")).toBeVisible();
  await expect(a).toHaveValue("local");
  await expect(b).toHaveValue("invalid");
  await b.fill("42");
  await click("Load values");
  await expect(a).toHaveValue("saved");
  await expect(b).toHaveValue("42");
  await expect(page.getByLabel("b type", { exact: true })).toHaveValue(
    "Integer",
  );
  await expect(page.locator(".cn-lab [role=alert]")).toHaveCount(0);
  await click("Apply");
  await expect(code).toHaveText("RETURN $b, $a");
});

// Similar session identifiers must not leak other transactions into the drill-down.
test("inspect a single session and keep management read only", async ({
  page,
}) => {
  await connectCatalog(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("checkbox", { name: "Read only" }).check();
  await click("Database");
  await click("Manage");
  await expect(page.getByLabel("Catalog action")).toHaveCount(0);
  await click("Monitor");
  await click("Sessions");
  await click("session-1");
  const table = page.getByRole("table", { name: "Transactions" });
  await expect(table).toContainText("first");
  await expect(table).not.toContainText("other");
  await click("All transactions");
  await expect(table).toContainText("other");
});

// Reusing a previous owner's cursor would skip matching nodes under the new filter.
test("keep the Find cursor only for the original binding", async ({ page }) => {
  await connectCatalog(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Find");
  await page.getByLabel("Find property").fill("owner");
  await page.getByLabel("Match value").fill("A");
  await click("Find nodes");
  const next = page.getByRole("button", { name: "Next 50 →" });
  await expect(next).toBeVisible();
  await click("Parameters 1");
  await page.getByLabel("$value", { exact: true }).fill("B");
  await click("Apply");
  await expect(next).toHaveCount(0);
  await click("Parameters 1");
  await page.getByLabel("$value", { exact: true }).fill("A");
  await click("Apply");
  await expect(next).toBeVisible();
});

// Exercise binary gRPC-Web decoding, the schema watcher and the real WASM worker.
test("complete contextual aliases and registered procedure outputs", async ({
  page,
}) => {
  await connectCatalog(page);
  const code = page.getByLabel("Cypher", { exact: true });
  const options = page.locator(".cm-tooltip-autocomplete");
  await code.fill("MATCH (return:Team) WITH return AS match RETURN match");
  await code.press("End");
  await code.press(".");
  await expect(options).toContainText("order");
  await expect(options).not.toContainText("status");
  await options.getByRole("option", { name: "order" }).click();
  await expect(code).toContainText("match.`order`");
  await code.fill("CALL app.open() YIELD ");
  await code.press("End");
  await code.press("Control+Space");
  await expect(options).toContainText("ticket");
  await expect(options).toContainText("state");
});
