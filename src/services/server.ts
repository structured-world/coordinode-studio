import { GrpcWebFetchTransport } from "@protobuf-ts/grpcweb-transport";
import { RpcError } from "@protobuf-ts/runtime-rpc";
import { activity, type Audit } from "./activity";
import {
  ScalarType,
  ConstraintKind,
  ConstraintState,
  IndexBuildState,
  IndexBuildPhase,
  IndexIntegrity,
  IndexCheckState,
  type PropertyDefinition,
} from "../protos/coordinode/v2/graph/schema";
import { ClusterServiceClient } from "../protos/coordinode/v1/admin/cluster.client";
import { NodeRole, NodeState } from "../protos/coordinode/v1/admin/cluster";
import { HealthServiceClient } from "../protos/coordinode/v1/health/health.client";
import { ServingStatus } from "../protos/coordinode/v1/health/health";
import { VectorServiceClient } from "../protos/coordinode/v1/query/vector.client";
import { TextServiceClient } from "../protos/coordinode/v1/query/text.client";
import { OperationServiceClient } from "../protos/coordinode/v1/operation/operation.client";
import { operations } from "./operations";
import { risk } from "../cypher/workbench";
import { retrieval, fields, type Tools } from "./tools";
import { PropertyValue } from "../protos/coordinode/v1/common/types";
import {
  ExecuteCypherRequest,
  type ExecuteCypherResponse,
} from "../protos/coordinode/v1/query/cypher";
import { CypherServiceClient } from "../protos/coordinode/v1/query/cypher.client";
import { SchemaServiceClient } from "../protos/coordinode/v2/graph/schema.client";
import { display, editable, scalar } from "./values";
import { listProcedures, type LoadSchema } from "../cypher/schema";
import {
  comparisonCells,
  type Execute,
  type Row,
  type Explain,
} from "../graph/graph";
import { parseScalar, type Editor } from "../graph/properties";

function types(defs: PropertyDefinition[]) {
  return Object.fromEntries(
    defs.map((p) => {
      const t = p.type?.type;
      return [
        p.name,
        t?.oneofKind === "scalar"
          ? ScalarType[t.scalar]
          : t?.oneofKind === "vector"
            ? "Vector (" + t.vector.dimensions + ")"
            : t?.oneofKind === "array"
              ? "Array"
              : "",
      ];
    }),
  );
}
export interface ServerOptions {
  audit?: Audit;
  /** Read the current access token for a host SSO gateway per request. */
  token?: () => string | undefined;
  apiKey?: () => string | undefined;
  /** Stable, non-secret account identifier for operation recovery. */
  account?: string;
  trackWrites?: boolean;
}

function unpack({ columns, rows }: ExecuteCypherResponse): Row[] {
  return rows.map(({ values }) => {
    if (values.length !== columns.length)
      throw Error("Result columns do not match row");
    const row: Row = {
      fields: Object.create(null),
      paths: Object.create(null),
      types: Object.create(null),
    };
    values.forEach((v, i) => {
      const key = columns[i]!;
      if (v.value.oneofKind === "pathValue") {
        const path = v.value.pathValue;
        row.paths[key] = {
          nodes: path.nodes.map(String),
          rels: path.rels.map((h) => ({
            source: String(h.source),
            target: String(h.target),
            edgeType: h.edgeType,
            ...(h.discriminator
              ? { discriminator: PropertyValue.toJsonString(h.discriminator) }
              : {}),
          })),
        };
      } else {
        row.fields[key] = display(v);
        const type = scalar(v);
        if (type) row.types![key] = type;
        else {
          // The display of a collection loses nested oneof tags and preserves map order.
          const cells = (row[comparisonCells] ??= Object.create(null));
          cells[key] = PropertyValue.toJson(v);
        }
      }
    });
    return row;
  });
}

export function server(
  origin: string,
  namespace: string,
  session: ServerOptions = {},
): {
  execute: Execute;
  editor: Editor;
  schema: LoadSchema;
  explain: Explain;
  tools: Tools;
} {
  const endpoint = URL.canParse(origin) ? new URL(origin) : undefined;
  const log = activity(session.audit);
  const transport = new GrpcWebFetchTransport({
    interceptors: [log.interceptor],
    baseUrl: origin,
    format: "binary",
    fetchInit: { redirect: "error" },
  });
  const client = new CypherServiceClient(transport);
  const catalog = new SchemaServiceClient(transport);
  const cluster = new ClusterServiceClient(transport);
  const health = new HealthServiceClient(transport);
  const recovery = operations(
    new OperationServiceClient(transport),
    JSON.stringify([
      endpoint?.origin,
      endpoint?.pathname,
      namespace,
      session.account,
    ]),
    options,
  );
  function options(signal: AbortSignal) {
    if (!endpoint || !["http:", "https:"].includes(endpoint.protocol))
      throw Error("Enter a gRPC-Web URL starting with http:// or https://");
    if (
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    )
      throw Error("Use a base URL without credentials, query or fragment");
    if (!namespace) throw Error("Enter a namespace");
    const meta: Record<string, string> = {
      "x-coordinode-namespace": namespace,
    };
    if (session.apiKey || session.token) {
      if (endpoint.protocol !== "https:")
        throw Error("Credentials require HTTPS");
      if (session.apiKey && session.token) throw Error("Choose one credential");
    }
    if (session.apiKey) {
      const key = session.apiKey();
      if (!key) throw Error("Sign in to continue");
      meta["x-coordinode-api-key"] = key;
    }
    if (session.token) {
      const token = session.token();
      if (!token) throw Error("Sign in to continue");
      meta.authorization = "Bearer " + token;
    }
    return { abort: signal, meta };
  }
  async function request(
    query: string,
    signal: AbortSignal,
    parameters: Record<string, PropertyValue> = {},
  ) {
    try {
      const send = (operation?: ExecuteCypherRequest["operation"]) =>
        client.executeCypher(
          ExecuteCypherRequest.create({
            query,
            parameters,
            ...(operation ? { operation } : {}),
          }),
          options(signal),
        ).response;
      const action = risk(query);
      if (
        !session.trackWrites ||
        query === listProcedures ||
        action === "read" ||
        action === "plan"
      )
        return await send();
      if ((session.apiKey || session.token) && !session.account?.trim())
        throw Error("Provide an account name for tracked writes");
      return await recovery.track(signal, send);
    } catch (error) {
      if (error instanceof RpcError) {
        let message: string;
        try {
          message = decodeURIComponent(error.message);
        } catch {
          throw error;
        }
        throw new Error(error.code + " · " + message, { cause: error });
      }
      throw error;
    }
  }
  function node(id: string): PropertyValue {
    if (!/^\d+$/.test(id) || BigInt(id) > 9223372036854775807n)
      throw Error("Invalid Cypher node ID");
    return { value: { oneofKind: "intValue", intValue: BigInt(id) } };
  }
  return {
    tools: {
      pending: recovery.pending,
      resolve: recovery.resolve,
      repairs: async (operation, s) =>
        (
          await catalog.listIndexBuildRepairs({ operation }, options(s))
            .response
        ).repairs.map(fields),
      retrieve: retrieval(
        new VectorServiceClient(transport),
        new TextServiceClient(transport),
        options,
      ),
      reports: {
        Activity: log.report,
        Constraints: async (s) =>
          (
            await catalog.listConstraints({}, options(s)).response
          ).constraints.map((c) =>
            fields({
              ...c,
              kind: ConstraintKind[c.kind],
              state: ConstraintState[c.state],
            }),
          ),
        Builds: async (s) =>
          (await catalog.listIndexBuilds({}, options(s)).response).builds.map(
            (b) =>
              fields({
                ...b,
                state: IndexBuildState[b.state],
                phase: IndexBuildPhase[b.phase],
              }),
          ),
        Checks: async (s) =>
          (await catalog.listIndexChecks({}, options(s)).response).checks.map(
            (c) =>
              fields({
                ...c,
                state: IndexCheckState[c.state],
                integrity: IndexIntegrity[c.integrity],
              }),
          ),
        Cluster: async (s) => {
          const status = await cluster.getClusterStatus({}, options(s))
            .response;
          return status.nodes.map((n) =>
            fields({
              ...n,
              role: NodeRole[n.role],
              state: NodeState[n.state],
              leader: status.leaderId,
              term: status.raftTerm,
              deployment: status.deployment,
            }),
          );
        },
        Health: async (s) => {
          const opts = options(s),
            status = await health.check({ service: "" }, opts).response;
          return [
            fields({
              status: ServingStatus[status.status],
              ...(await health.ready({}, opts).response),
            }),
          ];
        },
      },
      async index(op, value, s) {
        const opts = options(s),
          index = { oneofKind: "indexName" as const, indexName: value };
        if (op === "Check" || op === "Cancel check") {
          const c = await (
            op === "Check"
              ? catalog.checkIndex({ index }, opts)
              : catalog.cancelIndexCheck({ operation: BigInt(value) }, opts)
          ).response;
          return fields({
            ...c,
            state: IndexCheckState[c.state],
            integrity: IndexIntegrity[c.integrity],
          });
        }
        const b = await (
          op === "Reindex"
            ? catalog.reindex({ index }, opts)
            : catalog.cancelIndexBuild({ operation: BigInt(value) }, opts)
        ).response;
        return fields({
          ...b,
          state: IndexBuildState[b.state],
          phase: IndexBuildPhase[b.phase],
        });
      },
    },
    async schema(signal) {
      const opts = options(signal);
      const [{ labels }, { edgeTypes }] = await Promise.all([
        catalog.listLabels({}, opts).response,
        catalog.listEdgeTypes({}, opts).response,
      ]);
      return {
        labels: labels.map((l) => ({
          name: l.name,
          revision: String(l.schemaRevision),
          types: types(l.properties),
          properties: [...l.properties, ...l.computedProperties].map(
            (p) => p.name,
          ),
        })),
        relationships: edgeTypes.map((t) => ({
          name: t.name,
          revision: String(t.schemaRevision),
          types: types(t.properties),
          discriminator: t.discriminator,
          properties: t.properties.map((p) => p.name),
        })),
      };
    },
    async explain(query, signal, parameters = {}, onPlan) {
      const { plan } = await client.explainCypher(
        { query, parameters },
        options(signal),
      ).response;
      if (
        !plan ||
        (!plan.details.explain && !plan.operator && !plan.children.length)
      )
        throw Error("No execution plan returned");
      onPlan?.(plan);
      if (!plan.details.explain) return JSON.stringify(plan, null, 2);
      return [plan.details.explain, plan.details.suggestions]
        .filter(Boolean)
        .join("\n\n");
    },
    async execute(query, signal, parameters) {
      const response = await request(query, signal, parameters);
      return {
        rows: unpack(response),
        stats: Object.fromEntries(
          Object.entries(response.stats ?? {})
            .filter(([, v]) => typeof v !== "object" && v !== undefined)
            .map(([k, v]) => [k, String(v)]),
        ),
        executionMs: response.stats
          ? Number(response.stats.executionTimeMs)
          : undefined,
        committed: Boolean(response.stats?.commitTs),
      };
    },
    editor: {
      async load(id, signal) {
        const { columns, rows } = await request(
          "MATCH (n) WHERE id(n) = $node RETURN properties(n) AS attrs, recordVersion(n) AS rev",
          signal,
          { node: node(id) },
        );
        if (!rows.length) throw Error("Node no longer exists");
        const attrs = rows[0]!.values[columns.indexOf("attrs")]?.value;
        const rev = rows[0]!.values[columns.indexOf("rev")]?.value;
        if (
          attrs?.oneofKind !== "mapValue" ||
          rev?.oneofKind !== "bytesValue" ||
          rev.bytesValue.length !== 8 ||
          !rev.bytesValue.some(Boolean)
        )
          throw Error("No valid node revision or properties returned");
        return {
          id,
          revision: rev.bytesValue,
          fields: editable(attrs.mapValue.entries),
        };
      },
      async save(snapshot, changes, signal) {
        const entries = Object.fromEntries(
          changes.map((f) => [f.key, parseScalar(f)]),
        );
        const response = await request(
          "MATCH (n) WHERE id(n) = $node AND recordVersion(n) = $rev SET n += $patch RETURN n",
          signal,
          {
            node: node(snapshot.id),
            rev: {
              value: { oneofKind: "bytesValue", bytesValue: snapshot.revision },
            },
            patch: { value: { oneofKind: "mapValue", mapValue: { entries } } },
          },
        );
        if (!response.rows.length)
          throw Error(
            "Node changed or was removed. Reload to compare before saving.",
          );
        return unpack(response)[0]!;
      },
    },
  };
}
