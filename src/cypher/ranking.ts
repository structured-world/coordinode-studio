import type { Row } from "../graph/graph";
import { DistanceMetric } from "../protos/coordinode/v1/query/vector";
import { evidence, type Hit } from "../services/tools";

// VectorResult.distance carries the selected metric's raw score in both RPCs.
// Keep Cypher ordering and bar direction tied to the same convention.
const metrics: Partial<
  Record<
    DistanceMetric,
    {
      label: string;
      cypher: string;
      order: "ASC" | "DESC";
    }
  >
> = {
  [DistanceMetric.COSINE]: {
    label: "Cosine similarity",
    cypher: "vector_similarity",
    order: "DESC",
  },
  [DistanceMetric.DOT]: {
    label: "Dot product",
    cypher: "vector_dot",
    order: "DESC",
  },
  [DistanceMetric.L1]: {
    label: "Manhattan distance (L1)",
    cypher: "vector_manhattan",
    order: "ASC",
  },
  [DistanceMetric.L2]: {
    label: "Euclidean distance (L2)",
    cypher: "vector_distance",
    order: "ASC",
  },
};

export function rankingMetric(metric: DistanceMetric) {
  const definition = metrics[metric];
  if (!definition) throw Error("Choose a vector metric");
  return definition;
}

// CoordiNode extracts text_match only with a literal. Escape the two special
// characters of a single-quoted Cypher string, preserving actual line breaks.
export function searchLiteral(text: string) {
  return "'" + text.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'";
}

export interface RankedSource extends Hit {
  bm25?: number;
  traces?: { side: "vector" | "hybrid"; rank: number; paths: string[] }[];
}

// The generated queries return n as the destination and a as the optional start.
// Several paths can reach n. Compare first occurrences but keep every source row.
export function joinRankings(vector: Row[], hybrid: Row[]) {
  const sources = new Map<string, RankedSource>();
  for (const side of ["vector", "hybrid"] as const) {
    const rows = side === "vector" ? vector : hybrid;
    const descriptions = evidence(rows);
    rows.forEach(({ fields }, index) => {
      const id = fields.n;
      if (!id || !/^\d+$/.test(id))
        throw Error("Expected a destination node ID in column n");
      let source = sources.get(id);
      if (!source) {
        source = { id, traces: [] };
        sources.set(id, source);
      }
      const rank = index + 1;
      source.traces!.push({ side, rank, paths: descriptions[index]!.paths });
      const key = side === "vector" ? "vectorRank" : "hybridRank";
      if (source[key] === undefined) {
        source[key] = rank;
        if (
          side === "hybrid" &&
          fields.bm25?.trim() &&
          Number.isFinite(Number(fields.bm25))
        )
          source.bm25 = Number(fields.bm25);
        if (fields.score?.trim() && Number.isFinite(Number(fields.score)))
          source[side] = Number(fields.score);
      }
    });
  }
  return [...sources.values()];
}
export function rankChange(hit: Hit) {
  if (hit.vectorRank === undefined)
    return hit.hybridRank === undefined ? "Text only" : "Hybrid only";
  if (hit.hybridRank === undefined) return "Vector only";
  const delta = hit.vectorRank - hit.hybridRank;
  return delta > 0 ? "↑ " + delta : delta < 0 ? "↓ " + -delta : "Same rank";
}
