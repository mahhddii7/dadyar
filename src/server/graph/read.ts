import type { Citation } from "../storage/types";
import type { GraphLink, GraphNode, GraphView } from "@/types/graph";
import { normalizeText } from "../analysis/values";
import type { GraphScope } from "./store";

// Every statement that reads facts is restricted to the selected source IDs.
const selected = "src IN (SELECT value FROM json_each(?))";
const list = "(SELECT value FROM json_each(?))";
const maxNodes = 24;
const maxLinks = 32;
type DbRow = Record<string, unknown>;

function citation(scope: GraphScope, row: DbRow): Citation {
  const sourceId = String(row.src);
  return { sourceId, sourceName: scope.names.get(sourceId)!, sheet: String(row.sheet), rowNumber: Number(row.line) };
}

function getNodes(scope: GraphScope, keys: string[]): GraphNode[] {
  const statement = scope.db.prepare(`SELECT entity,kind,code,label,src,sheet,line FROM observations
    WHERE entity=? AND ${selected}
    ORDER BY (label<>code) DESC, src,sheet,line LIMIT 1`);
  return keys.flatMap(key => {
    const row = statement.get(key, scope.ids);
    return row ? [{ key, kind: String(row.kind), code: String(row.code), label: String(row.label), citation: citation(scope, row) }] : [];
  });
}

export function exactEntityKeys(scope: GraphScope, codes: string[]) {
  if (!codes.length) return [];
  return scope.db.prepare(`SELECT DISTINCT entity FROM observations WHERE ${selected}
    AND norm IN ${list} ORDER BY entity LIMIT 25`).all(scope.ids, JSON.stringify(codes)).map(r => String(r.entity));
}

function findKeys(scope: GraphScope, search: string) {
  if (!search) return scope.db.prepare(`SELECT entity FROM observations WHERE ${selected}
    GROUP BY entity ORDER BY CASE kind WHEN 'ساختمان' THEN 0 WHEN 'طبقه' THEN 1 ELSE 2 END, count(*) DESC,entity LIMIT ?`)
    .all(scope.ids, maxNodes + 1).map(r => String(r.entity));
  return scope.db.prepare(`SELECT entity, min(CASE WHEN norm=? OR search=? THEN 0 ELSE 1 END) AS rank
    FROM observations WHERE ${selected} AND (instr(norm,?) OR instr(search,?) OR instr(kind,?))
    GROUP BY entity ORDER BY rank,entity LIMIT ?`)
    .all(search, search, scope.ids, search, search, search, maxNodes + 1).map(r => String(r.entity));
}

function documentReferences(scope: GraphScope, keys: string[]) {
  const rows = scope.db.prepare(`WITH codes AS (
    SELECT DISTINCT norm FROM observations WHERE ${selected} AND entity IN ${list}
  ), unique_codes AS (
    SELECT norm FROM observations WHERE ${selected} AND norm IN (SELECT norm FROM codes)
    GROUP BY norm HAVING count(DISTINCT entity)=1
  ) SELECT src,section,page,code FROM mentions WHERE ${selected} AND code IN (SELECT norm FROM unique_codes)
    ORDER BY src,section,code LIMIT 9`).all(scope.ids, JSON.stringify(keys), scope.ids, scope.ids);
  return { more: rows.length > 8, items: rows.slice(0, 8).map(row => ({
    sourceId: String(row.src), sourceName: scope.names.get(String(row.src))!, sectionNumber: Number(row.section),
    page: row.page === null ? undefined : Number(row.page), excerpt: String(row.code),
  })) };
}

export function graphView(scope: GraphScope, options: { search?: string; focus?: string; depth?: number } = {}): GraphView {
  const { db, ids } = scope;
  const nodesCount = db.prepare(`SELECT count(DISTINCT entity) n FROM observations WHERE ${selected}`).get(ids)!;
  const linksCount = db.prepare(`SELECT count(*) n FROM (SELECT 1 FROM links WHERE ${selected} GROUP BY a,rel,b)`).get(ids)!;
  const notices = db.prepare("SELECT id,notices FROM graph_sources WHERE id IN " + list).all(ids)
    .flatMap(r => (JSON.parse(String(r.notices)) as string[]).map(n => scope.names.get(String(r.id)) + " · " + n));
  const search = normalizeText(options.search);
  const seeds = options.focus ? getNodes(scope, [options.focus]).map(n => n.key) : findKeys(scope, search);
  const focus = options.focus ? seeds[0] ?? null : search && seeds.length === 1 ? seeds[0] : null;
  const seen = new Set(focus ? [focus] : seeds.slice(0, maxNodes));
  const triples = new Map<string, { from: string; relation: string; to: string }>();
  let more = seeds.length > maxNodes;
  if (focus && seen.size) {
    let frontier = [...seen];
    const neighbors = db.prepare(`SELECT DISTINCT a,rel,b FROM links WHERE ${selected} AND (a IN ${list} OR b IN ${list})
      ORDER BY (rel='هم‌ردیف'),a,rel,b LIMIT ?`);
    const depth = Math.max(1, Math.min(3, options.depth ?? 2));
    for (let hop = 0; hop < depth && frontier.length; hop++) {
      const keys = JSON.stringify(frontier);
      const next = new Set<string>();
      const rows = neighbors.all(ids, keys, keys, maxLinks + 1);
      for (const { a, rel, b } of rows) {
        const from = String(a), relation = String(rel), to = String(b);
        const id = JSON.stringify([from, relation, to]);
        if (triples.has(id)) continue;
        if (triples.size === maxLinks || (seen.size >= maxNodes && (!seen.has(from) || !seen.has(to)))) {
          more = true; continue;
        }
        for (const key of [from, to]) if (!seen.has(key)) { seen.add(key); next.add(key); }
        triples.set(id, { from, relation, to });
      }
      frontier = [...next];
    }
  } else if (seen.size) {
    const keys = JSON.stringify([...seen]);
    const rows = db.prepare(`SELECT DISTINCT a,rel,b FROM links WHERE ${selected} AND a IN ${list} AND b IN ${list}
      ORDER BY a,rel,b LIMIT ?`).all(ids, keys, keys, maxLinks + 1);
    if (rows.length > maxLinks) more = true;
    for (const { a, rel, b } of rows.slice(0, maxLinks)) {
      triples.set(JSON.stringify([a, rel, b]), { from: String(a), relation: String(rel), to: String(b) });
    }
  }
  const proof = db.prepare(`SELECT src,sheet,min(line) AS line FROM links WHERE a=? AND rel=? AND b=? AND ${selected}
    GROUP BY src,sheet ORDER BY src,sheet LIMIT 3`);
  const links: GraphLink[] = [...triples.values()].map(triple => ({
    ...triple, citations: proof.all(triple.from, triple.relation, triple.to, ids).map(row => citation(scope, row)),
  }));
  const docs = documentReferences(scope, focus ? [focus] : [...seen]);
  return { nodes: getNodes(scope, [...seen]), links, focus, more: more || docs.more,
    totals: { nodes: Number(nodesCount.n), links: Number(linksCount.n) }, notices, documents: docs.items };
}
