import type { Dataset } from "./tools/datasets";
import type { SourceFile } from "../storage/types";
import type { EvidenceResult } from "@/types/analysis";
import { executeTool } from "./tools/execute";
import { normalizeText } from "./values";

const terms = new Map([
  ["جمع", "sum"], ["مجموع", "sum"], ["میانگین", "average"], ["متوسط", "average"],
  ["کمترین", "min"], ["کمینه", "min"], ["بیشترین", "max"], ["بیشینه", "max"],
]);
const tidy = (s: string) => normalizeText(s).replace(/[«»"']/gu, "").replace(/[_\s]+/gu," ").trim();
const fmt = (n: number) => n.toLocaleString("fa-IR", {maximumFractionDigits: 3});

export function metricAnswer(question: string, sources: SourceFile[], datasets: Map<string, Dataset>): { answer: string; finding: EvidenceResult } | undefined {
  if (!datasets.size || sources.some(s => s.kind !== "table")) return;
  let q = tidy(question).replace(/[؟?.!]+$/u,"").trim();
  q = q.replace(/\s+(?:(?:را|رو)\s+)?(?:چقدر است|چقدره|چقدر شد|چند است|محاسبه کن|حساب کن|بگو|نشان بده)$/u, "");
  const descending = !/از کم به زیاد/u.test(q);
  q = q.replace(/\s+(?:و )?از (?:کم به زیاد|زیاد به کم)(?: (?:مرتب کن|مرتب))?$/u, "");
  const allFiles = / (?:در |برای )?(?:همه|تمام|کل) (?:فایل ها|فایلها|جدول ها|جدولها)/u;
  const combined = allFiles.test(q);
  q = q.replace(allFiles, "").trim();
  const parts = q.split(/\s+به تفکیک\s+/u);
  if (parts.length > 2) return;
  const [expression, dimension] = parts;
  const rowCount = /^(?:تعداد|شمارش) (?:ردیف|رکورد)(?:ها| ها)?$/u.test(expression);
  const parsed = expression.match(/^(\S+)\s+(.+)$/u);
  const operation = rowCount ? "count" : parsed && terms.get(parsed[1]);
  if (!operation) return;
  const columnName = rowCount ? "" : parsed![2];
  const tables = [...datasets.values()];
  if (tables.length > 30 || (tables.length > 1 && !combined)) return;
  if (new Set(sources.map(s => s.contentHash).filter(Boolean)).size < sources.filter(s => s.contentHash).length) return;
  if (tables.some(t => !t.complete || t.columns.length !== tables[0].columns.length || !t.columns.every(c => tables[0].columns.includes(c)))) return;
  const resolve = (name: string) => {
    const matches = tables[0].columns.filter(c => tidy(c) === name);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const column = columnName ? resolve(columnName) : undefined;
  const group = dimension ? resolve(dimension) : undefined;
  if ((!rowCount && !column) || (dimension && !group)) return;
  if (column && /(شناسه|پلاک|شماره|کد|تاریخ|(?:id|code|date)$)/iu.test(column)) return;
  const metric = rowCount ? "تعداد ردیف" : parsed![1] + " " + column;
  if (group === metric) return;
  const output = executeTool({ type:"query", datasetIds:tables.map(t => t.id), groupBy:group ? [group] : [],
    metrics:[{ operation, name:metric, ...(column ? {column} : {}) }],
    sort:group ? [{column:metric, direction:descending ? "desc" : "asc"}] : [], limit:10,
  }, datasets, sources, "R1");
  const rows = datasets.get("R1")!.rows;
  const numeric = rows.filter(r => typeof r[metric] === "number");
  let answer: string;
  if (!numeric.length) answer = "مقدار عددی معتبر برای محاسبه در این محدوده پیدا نشد.";
  else if (!group) answer = `${metric} در ${fmt(output.coverage.scannedRows)} ردیف بررسی‌شده برابر ${fmt(Number(numeric[0][metric]))} است.`;
  else {
    const extreme = (value: unknown) => {
      const tied = numeric.filter(row => row[metric] === value);
      return tied.slice(0,4).map(row => String(row[group] ?? "").trim() || "بدون مقدار").join("، ")
        + (tied.length > 4 ? ` و ${fmt(tied.length - 4)} گروه دیگر` : "");
    };
    const first = numeric[0][metric], last = numeric.at(-1)![metric];
    const low = Number(descending ? last : first), high = Number(descending ? first : last);
    answer = high === low ? `${metric} در همهٔ ${fmt(numeric.length)} گروه دارای نتیجهٔ عددی یکسان است و برابر ${fmt(high)} است.`
      : `از ${fmt(output.coverage.scannedRows)} ردیف، بیشترین «${metric}» برای «${extreme(high)}» با ${fmt(high)} و کمترین برای «${extreme(low)}» با ${fmt(low)} است.`;
  }
  answer += " [R1]";
  if (group && numeric.length > 10) {
    const data = output.data as { rows: typeof rows };
    data.rows = [...numeric.slice(0, 8), ...numeric.slice(-2)];
    output.description += " · هشت گروه نخست و دو گروه پایانی در ترتیب خواسته‌شده";
  }
  if (tables.length > 1) answer += "\nردیف‌های جدول‌های هم‌ساختار با هم جمع‌آوری شدند. هر ردیف یک مشاهده در نظر گرفته شد.";
  if (output.warnings.length) answer += "\n" + output.warnings.join("\n");
  return {answer, finding:output};
}
