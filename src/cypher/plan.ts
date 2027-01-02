import type { QueryPlan } from "../protos/coordinode/v1/query/cypher";

export interface Plan {
  text: string;
  profile: boolean;
  tree?: QueryPlan | undefined;
  executionMs?: number | undefined;
  measuredRows?: number;
}

function classify(name: string, detail: string) {
  switch (name) {
    case "HnswScan":
      return { access: "HNSW" };
    case "TextIndexScan":
      return { access: "Full-text index" };
    case "IndexScan":
    case "IndexSeek":
      return { access: "Graph index" };
    case "VectorTopK":
    case "MaxSimTopK":
    case "EdgeVectorSearch":
      if (/\bstrategy:\s*HnswScan\(/.test(detail)) return { access: "HNSW" };
      if (/\bstrategy:\s*BruteForce\b/.test(detail))
        return {
          access: "Exact scan",
          check: "Inspect the number of vectors scored.",
        };
      return { access: "Vector" };
    case "VectorFilter":
      return { access: "Vector filter" };
    case "TextFilter":
      return { access: "Text filter" };
    case "RankFuse":
      return { access: "Rank fusion" };
    case "CartesianProduct":
    case "CrossJoin":
      return {
        check:
          "Every pair of input rows can contribute. Check join predicates.",
      };
    case "NodeScan":
      return {
        access: "Node scan",
        check: "Check label selectivity and available indexes.",
      };
    case "Sort":
    case "Distinct":
    case "ProjectDistinct":
    case "Aggregate":
      return { check: "Inspect intermediate row counts and memory use." };
    default:
      return {};
  }
}

function estimate(value?: string) {
  if (value?.trim() && Number.isFinite(Number(value))) return Number(value);
}

export function inspectPlan({ text, tree }: Plan) {
  const steps: {
    name: string;
    detail: string;
    depth: number;
    branch: boolean;
    id: number;
    access?: string;
    check?: string;
    rows?: number | undefined;
  }[] = [];
  function step(name: string, detail: string, depth: number, rows?: number) {
    const parent = steps.at(-1);
    if (parent && depth > parent.depth) parent.branch = true;
    steps.push({
      name,
      detail,
      depth,
      rows,
      id: steps.length,
      branch: false,
      ...classify(name, detail),
    });
  }
  const details = tree?.details;
  const source = details?.explain ?? text;
  const [first, ...blocks] = source.trim().split(/\r?\n\s*\r?\n/);
  const header = /^Cost:/.test(first!) ? first! : "";
  const notes = new Set<string>();
  if (tree && (tree.children.length || !details?.explain)) {
    const queue = [{ node: tree, depth: 0 }];
    while (queue.length) {
      const { node, depth } = queue.pop()!;
      const entries = Object.entries(node.details).filter(
        ([k]) => !["explain", "suggestions", "hints"].includes(k),
      );
      step(
        node.operator,
        entries.map(([k, v]) => k + ": " + v).join(" · "),
        depth,
        node.estimatedRows,
      );
      for (let i = node.children.length - 1; i >= 0; i--)
        queue.push({ node: node.children[i]!, depth: depth + 1 });
    }
  } else {
    const body = header ? blocks.shift() : first;
    for (const line of body?.split(/\r?\n/) ?? []) {
      const match = /^( *)(\w+)(.*)$/.exec(line);
      if (match) step(match[2]!, match[3]!, Math.floor(match[1]!.length / 2));
      else notes.add(line);
    }
    for (const note of blocks) notes.add(note);
  }
  for (const line of header.split("\n").slice(1)) notes.add(line);
  if (details?.hints && !header.includes("Hint:")) notes.add(details.hints);
  if (details?.suggestions) notes.add(details.suggestions);
  return {
    cost: estimate(details?.cost ?? header.match(/Cost:\s*([^\s|]+)/)?.[1]),
    rows:
      tree?.estimatedRows ??
      estimate(header.match(/Estimated rows:\s*([^\s|]+)/)?.[1]),
    time: estimate(
      details?.estimated_time_ms ??
        header.match(/Est\. time:\s*([\d.e+-]+)ms/)?.[1],
    ),
    notes: [...notes],
    steps,
  };
}
