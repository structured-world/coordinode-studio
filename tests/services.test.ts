import { test } from "node:test";
import assert from "node:assert/strict";
import { server } from "../src/services/server.ts";
import { compare } from "../src/cypher/workbench.ts";
import type { PropertyValue } from "../src/protos/coordinode/v1/common/types.js";
import {
  ExecuteCypherRequest,
  ExecuteCypherResponse,
  ExplainCypherResponse,
} from "../src/protos/coordinode/v1/query/cypher.js";
import {
  VectorSearchResponse,
  DistanceMetric,
  VectorIndexHealth_ServingState,
  HybridSearchRequest,
} from "../src/protos/coordinode/v1/query/vector.js";
import { TextSearchResponse } from "../src/protos/coordinode/v1/query/text.js";
import {
  EnrollIssuerResponse,
  ResumeIssuerRequest,
  ResumeIssuerResponse,
  OperationRef,
  OperationState,
  ResolveOperationRequest,
  ResolveOperationResponse,
  AcknowledgeOperationsRequest,
  AcknowledgeOperationsResponse,
} from "../src/protos/coordinode/v1/operation/operation.js";

const signal = new AbortController().signal;
const endpoint = "https://database.example";
// Endpoint credentials would enter the operation storage key. Only headers may carry them.
test("refuse credentials and query strings in connection URLs before transport", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected request");
  });
  for (const address of [
    "https://user@database.example",
    "https://database.example/?key=value",
    "https://database.example/#part",
  ]) {
    await assert.rejects(
      server(address, "west").execute("RETURN 1", signal),
      /base URL/,
    );
  }
  assert.equal(request.mock.callCount(), 0);
});
function reply(message: Uint8Array) {
  function frame(flag: number, payload: Uint8Array) {
    const header = Buffer.alloc(5);
    header[0] = flag;
    header.writeUInt32BE(payload.length, 1);
    return Buffer.concat([header, payload]);
  }
  return new Response(
    Buffer.concat([
      frame(0, message),
      frame(128, Buffer.from("grpc-status: 0\r\n")),
    ]),
    { headers: { "content-type": "application/grpc-web+proto" } },
  );
}

// A structured plan is valid without a text rendering. Preserve nested estimates.
test("decode the operator tree without executing the query", async (t) => {
  const response = ExplainCypherResponse.create({
    plan: {
      operator: "Limit",
      estimatedRows: 2,
      details: { cost: "8", estimated_time_ms: "0.5" },
      children: [
        {
          operator: "IndexScan",
          estimatedRows: 17,
          details: { index: "by_name" },
        },
      ],
    },
  });
  const request = t.mock.method(globalThis, "fetch", async () =>
    reply(ExplainCypherResponse.toBinary(response)),
  );
  let tree;
  const text = await server(endpoint, "west").explain(
    "MATCH (n) RETURN n LIMIT 2",
    signal,
    {},
    (p) => {
      tree = p;
    },
  );
  assert.equal(request.mock.callCount(), 1);
  assert.match(text, /by_name/);
  assert.deepEqual(tree, response.plan);
});

// Compare the typed wire values, even when the displayed text collides.
test("compare nested results and duplicates after binary gRPC-Web decoding", async (t) => {
  const int: PropertyValue = { value: { oneofKind: "intValue", intValue: 1n } };
  const str: PropertyValue = {
    value: { oneofKind: "stringValue", stringValue: "1" },
  };
  const list = (...values: PropertyValue[]): PropertyValue => ({
    value: { oneofKind: "listValue", listValue: { values } },
  });
  const map = (entries: Record<string, PropertyValue>): PropertyValue => ({
    value: { oneofKind: "mapValue", mapValue: { entries } },
  });
  const bytes = Uint8Array.of(1);
  const oldMap = map({ a: list(int), b: str });
  const reordered = map({ b: str, a: list(int) });
  const page = (cells: PropertyValue[]) =>
    ExecuteCypherResponse.toBinary(
      ExecuteCypherResponse.create({
        columns: ["cell"],
        rows: cells.map((cell) => ({ values: [cell] })),
      }),
    );
  const pages = [
    page([
      list(int),
      oldMap,
      oldMap,
      { value: { oneofKind: "bytesValue", bytesValue: bytes } },
      list(int, str),
      map({ x: int }),
      list(oldMap),
    ]),
    page([
      list(str),
      reordered,
      { value: { oneofKind: "documentValue", documentValue: bytes } },
      list(str, int),
      map({ x: str }),
      list(reordered),
    ]),
  ];
  t.mock.method(globalThis, "fetch", async () => reply(pages.shift()!));
  const client = server(endpoint, "west");
  const { rows: before } = await client.execute("RETURN $cell", signal);
  const { rows: after } = await client.execute("RETURN $cell", signal);
  // Nested containers must survive one parse, even when a leaf looks like JSON.
  assert.deepEqual(JSON.parse(before[1]!.fields.cell!), { a: ["1"], b: "1" });
  assert.deepEqual(JSON.parse(before[6]!.fields.cell!), [{ a: ["1"], b: "1" }]);
  assert.equal(before[0]!.fields.cell, '["1"]');
  assert.equal(before[0]!.fields.cell, after[0]!.fields.cell);
  assert.equal(before[3]!.fields.cell, after[2]!.fields.cell);
  assert.deepEqual(JSON.parse(JSON.stringify(before[0])), {
    fields: { cell: '["1"]' },
    paths: {},
    types: {},
  });
  assert.deepEqual(compare(before, after), {
    unchanged: 2,
    removed: [before[0], before[1], before[3], before[4], before[5]],
    added: [after[0], after[2], after[3], after[4]],
  });
});

// Exercise real binary requests across a lost write response and a client restart.
// An unknown result blocks the next write until its original identity settles.
test("recover a lost write without replay and resume the issuer", async (t) => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  const deployment = crypto.getRandomValues(new Uint8Array(16)),
    sequence = 9n;
  let state = OperationState.UNKNOWN,
    first: OperationRef | undefined,
    acks = 0,
    attempts = 0;
  const connect = () =>
    server(endpoint, "west", {
      apiKey: () => "example",
      account: "sam",
      trackWrites: true,
    });
  const initial = connect();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const data = (init.body as Uint8Array).slice(5);
    assert.equal(
      new Headers(init.headers).get("x-coordinode-namespace"),
      "west",
    );
    assert.equal(
      new Headers(init.headers).get("x-coordinode-api-key"),
      "example",
    );
    assert.equal(init.redirect, "error");
    switch (String(url).split("/").at(-1)) {
      case "EnrollIssuer":
        return reply(
          EnrollIssuerResponse.toBinary({
            deployment,
            incarnation: 1n,
            nextSequence: sequence,
          }),
        );
      case "ResumeIssuer": {
        const r = ResumeIssuerRequest.fromBinary(data);
        assert.deepEqual(r.issuer, first!.issuer);
        assert.equal(r.nextSequence, sequence + 1n);
        return reply(
          ResumeIssuerResponse.toBinary({
            deployment,
            nextSequence: r.nextSequence,
          }),
        );
      }
      case "ExecuteCypher": {
        const { operation } = ExecuteCypherRequest.fromBinary(data);
        assert.ok(operation);
        assert.deepEqual(
          OperationRef.fromJsonString(initial.tools.pending!()!),
          operation,
        );
        attempts++;
        if (!first) {
          first = operation;
          throw Error("connection lost");
        }
        assert.equal(operation.sequence, sequence + 1n);
        return reply(
          ExecuteCypherResponse.toBinary(
            ExecuteCypherResponse.create({ stats: { commitTs: 78n } }),
          ),
        );
      }
      case "ResolveOperation": {
        const r = ResolveOperationRequest.fromBinary(data);
        assert.deepEqual(r.operation, first);
        assert.equal(r.exclude, false);
        return reply(
          ResolveOperationResponse.toBinary({ state, commitTs: 77n }),
        );
      }
      case "AcknowledgeOperations": {
        const r = AcknowledgeOperationsRequest.fromBinary(data);
        assert.deepEqual(r.sequences, [sequence + BigInt(acks++)]);
        return reply(
          AcknowledgeOperationsResponse.toBinary(
            AcknowledgeOperationsResponse.create(),
          ),
        );
      }
      default:
        throw Error(String(url));
    }
  });
  await assert.rejects(
    initial.execute("CREATE (n:Example)", signal),
    /connection lost/,
  );
  const fresh = connect();
  assert.match(await fresh.tools.resolve!(false, signal), /^UNKNOWN/);
  await assert.rejects(fresh.execute("CREATE (x)", signal), /Resolve/);
  assert.equal(attempts, 1);
  state = OperationState.COMMITTED;
  assert.equal(await fresh.tools.resolve!(false, signal), "COMMITTED · 77");
  assert.equal((await fresh.execute("CREATE (y)", signal)).committed, true);
  assert.equal(acks, 2);
  assert.equal(attempts, 2);
  assert.equal(fresh.tools.pending!(), undefined);
  const activity = await fresh.tools.reports.Activity!(signal);
  assert.equal(activity.filter((e) => e.method === "ExecuteCypher").length, 1);
  assert.doesNotMatch(JSON.stringify(activity), /Bearer|example|CREATE/);
  assert.doesNotMatch(JSON.stringify([...store]), /example"|CREATE/);
  // A closed incarnation cannot be resumed. The next fresh write gets a new incarnation.
  const reopened = connect();
  t.mock.restoreAll();
  let enrolled = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const data = (init.body as Uint8Array).slice(5);
    switch (String(url).split("/").at(-1)) {
      case "ResumeIssuer":
        return new Response(null, {
          headers: {
            "content-type": "application/grpc-web+proto",
            "grpc-status": "9",
            "grpc-message": "issuer closed",
          },
        });
      case "EnrollIssuer":
        enrolled = true;
        return reply(
          EnrollIssuerResponse.toBinary({
            deployment,
            incarnation: 2n,
            nextSequence: 1n,
          }),
        );
      case "ExecuteCypher":
        assert.equal(
          ExecuteCypherRequest.fromBinary(data).operation?.incarnation,
          2n,
        );
        return reply(
          ExecuteCypherResponse.toBinary(
            ExecuteCypherResponse.create({ stats: { commitTs: 79n } }),
          ),
        );
      case "AcknowledgeOperations":
        return reply(
          AcknowledgeOperationsResponse.toBinary(
            AcknowledgeOperationsResponse.create(),
          ),
        );
      default:
        throw Error(String(url));
    }
  });
  assert.equal((await reopened.execute("CREATE (z)", signal)).committed, true);
  assert.equal(enrolled, true);
});

// The same source can have different ranks. Large IDs must not round into one hit.
test("rank vector, graph and text results independently", async (t) => {
  const a = 2n ** 54n,
    b = a + 1n;
  const db = server(endpoint, "east", { token: () => "sample" });
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(
      new Headers(init.headers).get("authorization"),
      "Bearer sample",
    );
    if (String(url).endsWith("/TextSearch"))
      return reply(
        TextSearchResponse.toBinary(
          TextSearchResponse.create({
            results: [{ nodeId: a, score: 3, snippet: "report" }],
          }),
        ),
      );
    const hybrid = String(url).endsWith("/HybridSearch");
    if (hybrid)
      assert.equal(
        HybridSearchRequest.fromBinary((init.body as Uint8Array).slice(5))
          .startNodeId,
        b,
      );
    return reply(
      VectorSearchResponse.toBinary(
        VectorSearchResponse.create({
          results: (hybrid ? [b] : [a, b]).map((nodeId, i) => ({
            node: { nodeId },
            distance: i,
          })),
          indexHealth: {
            servingState: VectorIndexHealth_ServingState.READY,
            indexedHlc: 42n,
          },
        }),
      ),
    );
  });
  const result = await db.tools.retrieve!(
    {
      label: "Doc",
      property: "vec",
      metric: DistanceMetric.COSINE,
      limit: 10,
      values: [1, 0],
      start: String(b),
      edge: "LINK",
      depth: 2,
      text: "report",
    },
    signal,
  );
  assert.deepEqual(result.hits, [
    {
      id: String(a),
      vector: 0,
      vectorRank: 1,
      textRank: 1,
      score: 3,
      snippet: "report",
    },
    { id: String(b), vector: 1, vectorRank: 2, hybrid: 0, hybridRank: 1 },
  ]);
  assert.match(result.health[0]!, /HNSW READY · HLC 42/);
});
