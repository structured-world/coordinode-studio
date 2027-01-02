import type { Scalar } from "./properties";
import type { NodeType } from "../protos/inspect";
import type { PropertyValue } from "../protos/coordinode/v1/common/types";
export interface Hop {
  source: string;
  target: string;
  edgeType: string;
  discriminator?: string;
}
export interface Path {
  nodes: string[];
  rels: Hop[];
}
// Comparison metadata stays out of JSON exports and the display projection.
export const comparisonCells = Symbol("comparisonCells");
export interface Row {
  [comparisonCells]?: Record<string, import("@protobuf-ts/runtime").JsonValue>;
  nodeTypes?: Record<string, NodeType>;
  types?: Record<string, Scalar>;
  fields: Record<string, string>;
  paths: Record<string, Path>;
}
export type Bindings = Record<string, PropertyValue>;
export type Explain = (
  query: string,
  signal: AbortSignal,
  parameters?: Bindings,
  onPlan?: (
    plan: import("../protos/coordinode/v1/query/cypher").QueryPlan,
  ) => void,
) => Promise<string>;
export type Execute = (
  query: string,
  signal: AbortSignal,
  parameters?: Record<string, PropertyValue>,
) => Promise<{
  rows: Row[];
  committed: boolean;
  stats?: Record<string, string>;
  executionMs?: number | undefined;
}>;
export type Item = {
  id: string;
  kind: string;
  nodeType?: NodeType;
  caption: string;
  props: Record<string, string>;
  types?: Record<string, Scalar>;
  parallel?: boolean;
  via?: string;
  source?: string;
  target?: string;
};

export function displayKind(item: Item) {
  return !item.source && item.nodeType ? item.nodeType.name : item.kind;
}

export function displayProperty(item: Item, key: string) {
  return item.nodeType?.property === key
    ? item.nodeType.name
    : item.props[key]!;
}

export const links = "MATCH p = (a)-[r]->(b) RETURN p, a, r, b LIMIT 50";
export const nodes = "MATCH (n) RETURN n LIMIT 50";
export type Direction = "both" | "out" | "in";
export function identifier(name: string) {
  return "`" + name.replaceAll("`", "``") + "`";
}
export function nodeId(id: string) {
  if (!/^[0-9]+$/.test(id)) throw Error("Invalid node identifier");
  return id;
}
export function arrows(direction: Direction, body: string) {
  return (
    (direction === "in" ? "<-" : "-") +
    "[" +
    body +
    "]" +
    (direction === "out" ? "->" : "-")
  );
}
export function shortestPath(
  start: string,
  end: string,
  direction: Direction,
  type: string,
) {
  return (
    "MATCH (a) WHERE id(a) = " +
    nodeId(start) +
    " MATCH (b) WHERE id(b) = " +
    nodeId(end) +
    " MATCH p = shortestPath((a)" +
    arrows(direction, (type ? ":" + identifier(type) : "") + "*..10") +
    "(b)) RETURN p, a, b LIMIT 1"
  );
}
export function neighbors(
  id: string,
  direction: Direction = "both",
  type = "",
) {
  return (
    "MATCH p = (a)" +
    arrows(direction, "r" + (type ? ":" + identifier(type) : "")) +
    "(b) WHERE id(a) = " +
    nodeId(id) +
    " RETURN p, a, r, b LIMIT 50"
  );
}

function relationshipPattern(hop: Hop) {
  return JSON.stringify([hop.source, hop.edgeType, hop.target]);
}

export function project(rows: Row[], previous: Item[] = []) {
  const graph = new Map(previous.map((item) => [item.id, item]));
  function node(
    id: string,
    kind?: string,
    props: Record<string, string> = {},
    nodeType?: NodeType,
  ) {
    if (!id) return;
    const old = graph.get(id);
    if (!kind && old) return;
    graph.set(id, {
      id,
      kind: kind ?? "Node",
      ...(nodeType && { nodeType }),
      caption:
        props.name ??
        props.title ??
        props.label ??
        nodeType?.name ??
        (kind ? kind + " " + id : id),
      props,
    });
  }
  for (const { fields, paths, types, nodeTypes } of rows) {
    const properties = (name: string) =>
      Object.fromEntries(
        Object.entries(fields)
          .filter(
            ([key]) =>
              key.startsWith(name + ".") &&
              !key.slice(name.length + 1).startsWith("__"),
          )
          .map(([key, v]) => [key.slice(name.length + 1), v]),
      );
    type Relationship = {
      hop: Hop;
      props: Record<string, string>;
      name: string;
    };
    type Projection = {
      variables: Relationship[];
      firstHop?: Hop;
      multipleIdentities: boolean;
    };
    const projections = new Map<string, Projection>();
    for (const [key, value] of Object.entries(fields)) {
      const name = key.slice(0, key.indexOf("."));
      const id = fields[name],
        source = fields[name + ".__src__"],
        target = fields[name + ".__tgt__"];
      if (key === name + ".__label__" && id) {
        const props = properties(name);
        const type =
          nodeTypes && Object.hasOwn(nodeTypes, name)
            ? nodeTypes[name]
            : undefined;
        node(
          id,
          value,
          props,
          type && Object.hasOwn(props, type.property) ? type : undefined,
        );
      }
      if (key === name + ".__type__" && source && target) {
        const hop = { source, target, edgeType: value };
        const rel = { name, hop, props: properties(name) };
        const pattern = relationshipPattern(hop);
        const group = projections.get(pattern);
        if (group) group.variables.push(rel);
        else
          projections.set(pattern, {
            variables: [rel],
            multipleIdentities: false,
          });
      }
    }
    function edge(h: Hop, rel?: Relationship) {
      node(h.source);
      node(h.target);
      const id = JSON.stringify([
        h.source,
        h.edgeType,
        h.target,
        h.discriminator,
      ]);
      if (!rel && graph.has(id)) return;
      graph.set(id, {
        id,
        kind: h.edgeType,
        caption: h.edgeType,
        source: h.source,
        target: h.target,
        parallel: h.discriminator !== undefined,
        types: Object.fromEntries(
          Object.entries(types ?? {})
            .filter(
              ([k]) =>
                rel &&
                k.startsWith(rel.name + ".") &&
                Object.hasOwn(rel.props, k.slice(rel.name.length + 1)),
            )
            .map(([k, t]) => [k.slice(k.indexOf(".") + 1), t]),
        ),
        props: {
          ...(h.discriminator !== undefined
            ? { discriminator: h.discriminator }
            : {}),
          ...rel?.props,
        },
      });
    }
    // Variables expose endpoints and type, but only paths carry the hop identity.
    // Resolve the entire row before attaching fields, including to the first hop.
    const matches = [];
    for (const path of Object.values(paths)) {
      for (const id of path.nodes) node(id);
      for (const hop of path.rels) {
        const group = projections.size
          ? projections.get(relationshipPattern(hop))
          : undefined;
        if (group) {
          if (!group.firstHop) group.firstHop = hop;
          else if (group.firstHop.discriminator !== hop.discriminator)
            group.multipleIdentities = true;
        }
        matches.push({ hop, group });
      }
    }
    for (const { hop, group } of matches) {
      edge(
        hop,
        group && !group.multipleIdentities && group.variables.length === 1
          ? group.variables[0]
          : undefined,
      );
    }
    for (const group of projections.values())
      if (!group.firstHop)
        for (const rel of group.variables) edge(rel.hop, rel);
  }
  return [...graph.values()];
}

export function tableRows(rows: Row[]) {
  return rows.map(({ fields, paths }) => ({
    ...fields,
    ...Object.fromEntries(
      Object.entries(paths).map(([k, p]) => [k, JSON.stringify(p)]),
    ),
  }));
}
