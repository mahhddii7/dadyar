import type { EvidenceResult } from "@/types/analysis";
import type { GraphView } from "@/types/graph";
import type { Citation, SourceFile } from "../storage/types";
import { documentChunks } from "../analysis/tools/execute-documents";
import { normalizeText } from "../analysis/values";
import { codeMentions } from "./entities";
import { exactEntityKeys, graphView } from "./read";
import { selectedGraph } from "./store";

export function graphEvidence(sources: SourceFile[], view: GraphView, id: string): EvidenceResult {
  const describe = (key: string) => {
    const node = view.nodes.find(n => n.key === key)!;
    return `${node.kind} ${node.label}${node.label === node.code ? "" : " (" + node.code + ")"}`;
  };
  const paths = view.links.map(link => ({
    from: describe(link.from), relation: link.relation, to: describe(link.to), sources: link.citations,
  }));
  const sectionCache = new Map<string, ReturnType<typeof documentChunks>>();
  const documents = view.documents.map(ref => {
    if (!sectionCache.has(ref.sourceId)) sectionCache.set(ref.sourceId, documentChunks(sources.find(s => s.id === ref.sourceId)!));
    const chunk = sectionCache.get(ref.sourceId)![ref.sectionNumber! - 1];
    const index = normalizeText(chunk.text).indexOf(ref.excerpt!);
    return { ...ref, excerpt: chunk.text.slice(Math.max(0, index - 120), Math.max(0, index) + 240) };
  });
  const refs = [...view.nodes.map(n => n.citation), ...paths.flatMap(p => p.sources), ...documents];
  const citations = [...new Map(refs.map(c => [JSON.stringify([c.sourceId, c.sheet, c.rowNumber, c.sectionNumber]), c])).values()];
  return { id, tool: "graph_lookup", description: view.focus ? `ارتباط‌های ${describe(view.focus)}` : "ارتباط‌های ثبت‌شده در منابع انتخابی",
    data: { focus: view.focus ? describe(view.focus) : null, entities: view.nodes.map(n => describe(n.key)), paths, documents },
    citations, warnings: [...view.notices, ...(view.more ? ["فقط بخشی از همسایگی گراف نمایش داده شده است."] : [])],
    coverage: { scannedRows: 0, matchedRows: paths.length, returnedRows: paths.length, totalResultRows: view.totals.links,
      completeInput: !view.notices.length, limitedOutput: view.more || paths.length < view.totals.links } };
}

export function questionGraph(question: string, sources: SourceFile[]) {
  const codes = codeMentions(question);
  if (!codes.length) return;
  const scope = selectedGraph(sources);
  const keys = exactEntityKeys(scope, codes);
  // A floor ID alone may identify several different floors. Ask the model
  // to disambiguate from the catalog instead of choosing a building silently.
  if (keys.length !== 1 || codes.length !== 1) return;
  return graphEvidence(sources, graphView(scope, { focus: keys[0], depth: 3 }), "R1");
}

export function describeGraph(item: EvidenceResult) {
  const data = item.data as { focus: string | null; entities: string[]; paths: Array<{from: string; relation: string; to: string}>; documents: Citation[] };
  const lines = data.paths.slice(0, 8).map(p => `• ${p.from} — ${p.relation} — ${p.to} [${item.id}]`);
  if (!lines.length) lines.push(`برای ${data.focus ?? "این جست‌وجو"} رابطهٔ دیگری در محدودهٔ بررسی پیدا نشد. [${item.id}]`);
  if (data.documents.length) lines.push(`اشارهٔ متنی در ${[...new Set(data.documents.map(c => c.sourceName))].join("، ")} هم پیدا شد. [${item.id}]`);
  if (data.paths.length > 8 || item.warnings.length) lines.push("جزئیات و محدودهٔ شواهد را در گزارش ببینید.");
  return lines.join("\n");
}
