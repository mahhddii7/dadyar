import type { EvidenceResult } from "@/types/analysis";
import { normalizeText } from "./values";

export function requestsOverview(question: string) {
  const q = normalizeText(question).replace(/[‌؟?!.،]/g, "").replace(/\s+/g, " ").trim();
  return q === "از این فایلها چه الگو و مشکلی در دادهها میبینی" || /^(?:یک |یه )?(?:نمای کلی|خلاصه(?:ای)?|تحلیل کلی|جمع بندی|جمعبندی) (?:از )?(?:این |کل )?(?:فایلها|فایل ها|دادهها|داده ها|جدولها|جدول ها)(?:ی انتخابشده|ی انتخاب شده)?(?: را| رو)?(?: بده| بنویس| نشان بده| ارائه کن)?$/u.test(q)
    || /^(?:از )?این (?:فایلها|فایل ها|دادهها|داده ها|دیتاها|دیتا)(?:یی)?(?: که فرستادم)? (?:چی (?:میفهمی|می فهمی)|چه اطلاعاتی دارند|چه نتیجه.?ای میگیری)$/u.test(q)
    || /^(?:ساختار و )?تعداد ردیف(?:های)? هر فایل(?: را| رو)? (?:نشان بده|بگو)$/u.test(q);
}

type Stat = { column: string; missing: number; distinct: number; numericValues: number;
  numeric?: { min: number; max: number; average: number };
  top?: Array<{ value: string; count: number; percentOfRows: number }> };
type Profile = { file: string; rows: number; columns: string[]; statistics: Stat[] };
const fmt = (n: number) => n.toLocaleString("fa-IR", { maximumFractionDigits: 2 });
const idColumn = /شناسه|پرسنلی|پلاک|شماره|تاریخ|کد|(?:id|code|date|number)$|^(?:name|نام)/iu;

export function summarizeProfiles(evidence: EvidenceResult[]) {
  return evidence.flatMap(item => (item.data as Profile[]).map(p => {
    const stats = p.statistics;
    const parts = [`«${p.file}» ${fmt(p.rows)} ردیف و ${fmt(p.columns.length)} ستون دارد.`];
    const dimensions = stats.filter(s => !idColumn.test(s.column) && !!s.top?.length && !s.numericValues && s.distinct > 1 && s.distinct < p.rows);
    const dimension = dimensions.sort((a, b) => b.top![0].percentOfRows - a.top![0].percentOfRows)[0];
    if (dimension) {
      const first = dimension.top![0];
      parts.push(`در ستون «${dimension.column}»، مقدار «${first.value}» در ${fmt(first.count)} ردیف از ${fmt(p.rows)} ردیف دیده می‌شود (${fmt(first.percentOfRows)}٪).`);
    }
    const measure = stats.find(s => s.numeric && !idColumn.test(s.column) && s.numericValues === p.rows - s.missing);
    if (measure?.numeric) parts.push(`«${measure.column}» بین ${fmt(measure.numeric.min)} و ${fmt(measure.numeric.max)} است. میانگین ${fmt(measure.numericValues)} مقدار عددی آن ${fmt(measure.numeric.average)} است.`);
    const missing = [...stats].sort((a,b) => b.missing - a.missing)[0];
    if (missing?.missing) parts.push(`«${missing.column}» در ${fmt(missing.missing)} ردیف خالی است.`);
    if (stats.length < p.columns.length) parts.push(`شاخص‌ها برای ${fmt(stats.length)} ستون نخست محاسبه شدند.`);
    return parts.join(" ") + ` [${item.id}]`;
  })).join("\n\n");
}
