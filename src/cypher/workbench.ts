import type { Bindings, Row } from "../graph/graph";
import { comparisonCells, identifier } from "../graph/graph";
import { parseScalar, type Scalar } from "../graph/properties";
import { scalarType, type Schema } from "./schema";

export const types = [
  "String",
  "Integer",
  "Float",
  "Boolean",
  "Timestamp (µs)",
  "Vector",
] as const;
export interface Parameter {
  key: string;
  type: Scalar | "Vector";
  text: string;
}
export interface Draft {
  name: string;
  query: string;
  parameters: Parameter[];
}
export type Run = Draft & {
  rows: Row[];
  ms: number;
  at: number;
  committed: boolean;
  stats: Record<string, string>;
  plan?: import("./plan").Plan | undefined;
  next?: string | undefined;
};
export function readDraft(input: unknown): Draft {
  if (!input || typeof input !== "object") throw Error("Expected a query");
  const { name, query, parameters } = input as Draft;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    typeof query !== "string" ||
    !Array.isArray(parameters) ||
    parameters.some(
      (p) =>
        !p ||
        typeof p.key !== "string" ||
        typeof p.text !== "string" ||
        !types.includes(p.type),
    )
  )
    throw Error("Invalid query or parameters");
  return {
    name,
    query,
    parameters: parameters.map(({ key, text, type }) => ({ key, text, type })),
  };
}
export function vector(text: string): number[] {
  const list: unknown = JSON.parse(text);
  if (
    !Array.isArray(list) ||
    !list.length ||
    !list.every((n) => typeof n === "number" && Number.isFinite(Math.fround(n)))
  )
    throw Error("Expected a nonempty array of finite float32 values");
  return list;
}
// Scan incomplete drafts synchronously, including while the parser worker loads.
// Consume each quoted span or comment once, even when its terminator is missing.
function scanDraft(query: string, parameters?: Set<string>) {
  const word = /[a-zA-Z_]\w*/y;
  let parameter = false;
  let code = "",
    start = 0;
  for (let i = 0; i < query.length;) {
    const ch = query[i]!;
    if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") {
      i++;
      continue;
    }
    const from = i;
    if (query.startsWith("//", i)) {
      i = query.indexOf("\n", i + 2);
      if (i < 0) i = query.length;
    } else if (query.startsWith("/*", i)) {
      const end = query.indexOf("*/", i + 2);
      i = end < 0 ? query.length : end + 2;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      i++;
      // Preserve the full draft key written by identifier(). The language
      // service still reports quoting unsupported by the active dialect.
      while (i < query.length) {
        if (query[i] === ch) {
          if (ch !== "`" || query[i + 1] !== "`") break;
          i += 2;
          continue;
        }
        if (ch !== "`" && query[i] === "\\" && i + 1 < query.length) i++;
        i++;
      }
      if (i < query.length) {
        if (parameter && ch === "`" && i > from + 1)
          parameters?.add(query.slice(from + 1, i).replaceAll("``", "`"));
        i++;
      }
      parameter = false;
    } else {
      if (parameter) {
        parameter = false;
        word.lastIndex = i;
        const name = word.exec(query);
        if (name) {
          parameters?.add(name[0]);
          i = word.lastIndex;
        }
      }
      if (i === from) {
        parameter = ch === "$";
        i++;
        continue;
      }
    }
    if (!parameters) code += query.slice(start, from) + " ";
    start = i;
  }
  return parameters ? "" : code + query.slice(start);
}
export function names(query: string) {
  const parameters = new Set<string>();
  scanDraft(query, parameters);
  return [...parameters];
}
export function bind(params: Parameter[], query: string): Bindings {
  const used = new Set(names(query));
  const result: Bindings = Object.create(null);
  for (const p of params) {
    if (!used.has(p.key)) continue;
    if (Object.hasOwn(result, p.key))
      throw Error("Duplicate parameter $" + p.key);
    if (["__proto__", "constructor", "prototype"].includes(p.key))
      throw Error("Reserved parameter name");
    result[p.key] =
      p.type === "Vector"
        ? {
            value: {
              oneofKind: "vectorValue",
              vectorValue: { values: vector(p.text) },
            },
          }
        : parseScalar({ ...p, type: p.type });
  }
  for (const name of used)
    if (!Object.hasOwn(result, name))
      throw Error("Set $" + name + " in Parameters");
  return result;
}
// UI confirmation is advisory. Authorization is enforced by the database or host.
export function risk(query: string) {
  const sql = scanDraft(query).trim();
  if (/^EXPLAIN\b/i.test(sql)) return "plan";
  if (
    /\b(?:DROP|DELETE|TRUNCATE|REMOVE|REVOKE|GRANT|TERMINATE|ALTER|DENY|KILL|PURGE)\b/i.test(
      sql,
    )
  )
    return "destructive";
  if (
    /\b(?:CREATE|SET|MERGE|CALL|REINDEX|LOAD|INSERT|UPDATE|UPSERT|PUBLISH|CANCEL|RENAME|START|STOP)\b/i.test(
      sql,
    )
  )
    return "write";
  return "read";
}
function key(row: Row) {
  const cells = row[comparisonCells];
  const typed = cells ? { ...row, fields: { ...row.fields, ...cells } } : row;
  return JSON.stringify(typed, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
export function compare(before: Row[], after: Row[]) {
  const pending = new Map<string, Row[]>();
  for (const r of before) {
    const id = key(r);
    const bucket = pending.get(id);
    if (bucket) bucket.push(r);
    else pending.set(id, [r]);
  }
  const added: Row[] = [];
  for (const r of after) if (!pending.get(key(r))?.pop()) added.push(r);
  return {
    added,
    removed: [...pending.values()].flat(),
    unchanged: after.length - added.length,
  };
}
export function pageQuery(
  label: string,
  field: string,
  after: string,
  distribution = false,
) {
  const prop = field ? "n." + identifier(field) : "";
  const conditions: string[] = [];
  if (prop && !distribution) conditions.push(prop + " = $value");
  if (after) {
    if (!/^\d+$/.test(after)) throw Error("Invalid cursor");
    conditions.push("id(n) > " + after);
  }
  const start =
    "MATCH (n" +
    (label ? ":" + identifier(label) : "") +
    ")" +
    (conditions.length ? " WHERE " + conditions.join(" AND ") : "");
  if (distribution) {
    if (!prop) throw Error("Choose a property");
    return (
      start +
      " RETURN " +
      prop +
      " AS value, count(*) AS total ORDER BY total DESC LIMIT 50"
    );
  }
  return start + " RETURN n ORDER BY id(n) LIMIT 50";
}
// Page only the ordered node queries produced by Find. Never rewrite a user's statement.
export function nextPage(query: string, rows: Row[]) {
  if (rows.length !== 50) return;
  const m =
    /^MATCH \(n(?::(`(?:[^`]|\x60\x60)*`))?\)(?: WHERE (?:n\.(`(?:[^`]|\x60\x60)*`) = \$value(?: AND )?)?(?:id\(n\) > \d+)?)? RETURN n ORDER BY id\(n\) LIMIT 50$/.exec(
      query,
    );
  const after = rows.at(-1)?.fields.n;
  if (!m || !after || !/^\d+$/.test(after)) return;
  const unquote = (s?: string) =>
    s ? s.slice(1, -1).replaceAll("``", "`") : "";
  return pageQuery(unquote(m[1]), unquote(m[2]), after);
}
export function phrase(input: string, schema: Schema): Draft {
  const m =
    /^(find|show|count)\s+(.+?)(?:\s+where\s+(.+?)\s*(?:=|\bis\b)\s*(.+)|\s+connected to\s+(.+))?$/i.exec(
      input.trim(),
    );
  if (!m)
    throw Error(
      "Try Find Label where property is value, Show Label connected to Label, or Count Label",
    );
  function resolve(name: string, options: string[]) {
    const hits = options.filter((v) => v.toLowerCase() === name.toLowerCase());
    if (hits.length !== 1) throw Error("Unknown or ambiguous name: " + name);
    return hits[0]!;
  }
  const labels = schema.labels.map((l) => l.name),
    label = resolve(m[2]!, labels);
  const entry = schema.labels.find((l) => l.name === label)!;
  const count = m[1]!.toLowerCase() === "count";
  const parameters: Parameter[] = [];
  let query = "MATCH " + (m[5] ? "p = " : "") + "(n:" + identifier(label) + ")";
  if (m[5]) query += "-[r]-(b:" + identifier(resolve(m[5], labels)) + ")";
  if (m[3]) {
    // Undeclared properties are valid in open schemas. Preserve the user's spelling.
    const field = m[3];
    const prop = entry.properties.some(
      (p) => p.toLowerCase() === field.toLowerCase(),
    )
      ? resolve(field, entry.properties)
      : field;
    query += " WHERE n." + identifier(prop) + " = $value";
    const text = m[4]!;
    const kind = entry.types?.[prop];
    const type = scalarType(kind) ?? "String";
    parameters.push({ key: "value", type, text });
  }
  return {
    name: input,
    parameters,
    query:
      query +
      (count
        ? " RETURN count(DISTINCT n) AS total"
        : m[5]
          ? " RETURN p, n, r, b LIMIT 50"
          : " RETURN n LIMIT 50"),
  };
}
