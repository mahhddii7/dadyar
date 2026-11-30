import type { EvidenceResult } from "@/types/analysis";
import type { SourceFile } from "../storage/types";
import { normalizeText } from "../analysis/values";
import { graphEvidence } from "./evidence";
import { graphView } from "./read";
import { selectedGraph } from "./store";

function personInQuestion(question: string) {
  const q = normalizeText(question).replace(/[؟?!.«»]/gu,"").trim();
  const match = q.match(/^(?:نفر |کارمند |فرد )?(.{1,90}?)\s+(?:(?:در )?(?:کدام|کدوم|چه) (?:ساختمان|طبقه|سیت|صندلی)(?: و (?:ساختمان|طبقه|سیت|صندلی))*(?:ای|ی)?(?: (?:است|هست|قرار دارد|کار میکند|مستقر است|مستقر شده|سیت دارد|میشیند|میشینه))?|کجاست|کجا (?:مستقر است|مستقر شده|کار میکند|میشیند|میشینه))$/u);
  return match?.[1];
}

export function personLocation(question: string, sources: SourceFile[]): { answer: string; finding: EvidenceResult; clarify?: boolean } | undefined {
  const term = personInQuestion(question);
  if (!term) return;
  const scope = selectedGraph(sources);
  const matches = scope.db.prepare(`SELECT DISTINCT entity FROM observations WHERE src IN (SELECT value FROM json_each(?))
    AND kind='نفر' AND (search=? OR norm=?) ORDER BY entity LIMIT 2`).all(scope.ids, term, term);
  if (!matches.length) return;
  if (matches.length > 1) {
    const view = graphView(scope, { search: term });
    return { answer: "چند نفر با این نام در فایل‌ها ثبت شده‌اند. شناسهٔ نفر مدنظرت کدام است؟", finding: graphEvidence(sources, view, "R1"), clarify:true };
  }
  const key = String(matches[0].entity);
  const view = graphView(scope, {focus:key, depth:3});
  if (view.more || view.notices.length) return;
  const seen = new Set([key]);
  const steps = [];
  const allowed = new Set(["ثبت‌شده برای سیت","ثبت‌شده در طبقه","ثبت‌شده در ساختمان","در طبقه","در ساختمان"]);
  for (let h=0; h<3; h++) {
    const next = view.links.filter(e => seen.has(e.from) && !seen.has(e.to) && allowed.has(e.relation));
    for (const edge of next) { seen.add(edge.to); steps.push(edge); }
  }
  const nodes = view.nodes.filter(n => seen.has(n.key));
  const root = nodes.find(n => n.key === key)!;
  const locations = nodes.filter(n => n.key !== key);
  const finding = graphEvidence(sources, { ...view, nodes, links:steps, documents:[] }, "R1");
  if (!locations.length) return { answer: `برای «${root.label}» در ردیف‌های بررسی‌شده محل استقرار ثبت نشده است. [R1]`, finding };
  if (new Set(locations.map(n => n.kind)).size !== locations.length) {
    return { answer: `برای «${root.label}» چند محل استقرار ثبت شده است. برای انتخاب محل فعلی، تاریخ یا مرجع تخصیص را مشخص کن. [R1]`, finding, clarify:true };
  }
  const place = ["ساختمان","طبقه","سیت"].map(kind => locations.find(n => n.kind === kind)).filter(n => !!n)
    .map(n => `${n.kind} «${n.label}»`).join("، ");
  return { answer: `محل ثبت‌شده برای «${root.label}» در فایل‌های انتخاب‌شده، ${place} است. [R1]`, finding };
}
