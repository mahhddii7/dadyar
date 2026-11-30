import { normalizeField, seatOccupancy } from "../analysis/seat-roster";
import { normalizeText } from "../analysis/values";
import type { TableRow } from "../storage/types";

type Field = { column: string; kind: string; namespace: string; title?: string };
export type FactNode = { key: string; kind: string; code: string; label: string };
type Pair = [FactNode, string, FactNode];

const roles: Record<string, string[]> = {
  ساختمان: ["ساختمان", "building", "site"],
  طبقه: ["طبقه", "floor", "level"],
  سیت: ["سیت", "صندلی", "میزکار", "seat", "desk"],
  نفر: ["نفر", "کارمند", "پرسنل", "پرسنلی", "کاربر", "person", "personnel", "employee", "user", "occupant"],
  واحد: ["واحد", "واحدسازمانی", "دپارتمان", "department", "team"],
  درخواست: ["درخواست", "request"],
  رسید: ["رسید", "receipt"],
  فاکتور: ["فاکتور", "invoice"],
  کالا: ["کالا", "قلم", "item", "product"],
};
const canonical = new Map(Object.entries(roles).flatMap(([kind, words]) => words.map(word => [word, kind] as const)));
const header = (value: string) => normalizeText(value).replace(/[\s_.\-›]+/gu, "");
const display = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

export function graphFields(columns: string[], dataset: string) {
  const grouped = new Map<string, string[]>();
  const titles = new Map<string, string[]>();
  const issues: string[] = [];
  for (const column of columns) {
    const token = header(column);
    const title = token.match(/^نام(.+)$/u)?.[1] ?? token.match(/^(.+?)(?:name|title)$/u)?.[1];
    if (title) {
      const kind = canonical.get(title) ?? title;
      titles.set(kind, [...titles.get(kind) ?? [], column]);
    }
    const subject = token.match(/^(?:شناسه|شماره|کد)(.+)$/u)?.[1]
      ?? token.match(/^(.+?)(?:identifier|number|code|id)$/u)?.[1];
    const explicitId = /^(?:شناسه|شماره|کد)/u.test(token) || /(?:[_\s.\-](?:id|identifier|code|number)|Id|ID|Code|Number|Identifier)$/u.test(column);
    let kind = subject && (canonical.has(subject) || explicitId) ? canonical.get(subject) ?? subject : undefined;
    if (!kind && /^(id|شناسه|کد|code)$/u.test(token)) kind = dataset;
    if (kind) grouped.set(kind, [...grouped.get(kind) ?? [], column]);
  }
  // Bare IDs are local to the table; display names never become cross-file keys.
  const fields: Field[] = [];
  for (const [kind, candidates] of grouped) {
    if (candidates.length !== 1) {
      issues.push(`برای «${kind}» چند ستون شناسه وجود دارد. رابطهٔ این نوع از این شیت ساخته نشد.`);
      continue;
    }
    const names = titles.get(kind) ?? [];
    const onlyName = columns.find(column => ["نام", "name"].includes(header(column)));
    const token = header(candidates[0]);
    const namespace = /^(?:شماره)|number$/u.test(token) ? "number" : /^(?:کد)|code$/u.test(token) ? "code" : "id";
    fields.push({ kind, namespace, column: candidates[0], title: names.length === 1 ? names[0] : kind === "نفر" ? onlyName : undefined });
  }
  const status = fields.some(f => f.kind === "سیت") ? columns.find(c =>
    ["status", "وضعیت", "وضعیتسیت", "وضعیتصندلی", "وضعیتتخصیص", "seatstatus", "occupancystatus", "isoccupied"].includes(normalizeField(c))) : undefined;
  return { fields, issues, status };
}

export function rowFacts(fields: Field[], row: TableRow, dataset: string, status?: string) {
  const parts = new Map(fields.map(field => [field.kind, [field.namespace, normalizeText(display(row[field.column]))]]));
  const scopePart = (kind: string) => parts.get(kind)?.[1] ? parts.get(kind)! : ["source", dataset];
  const nodes = new Map<string, FactNode>();
  for (const { kind, column, title, namespace } of fields) {
    const code = display(row[column]);
    if (!code) continue;
    const context: string[] = [];
    if (kind === "طبقه" || kind === "سیت") context.push(...scopePart("ساختمان"));
    if (kind === "سیت") context.push(...scopePart("طبقه"));
    const key = JSON.stringify([kind, namespace, ...context, normalizeText(code)]);
    const label = title && display(row[title]) || code;
    nodes.set(kind, { key, kind: kind === dataset ? "رکورد" : kind, code, label });
  }
  const pairs: Pair[] = [];
  const connect = (from: string, relation: string, to: string) => {
    const a = nodes.get(from), b = nodes.get(to);
    if (a && b) pairs.push([a, relation, b]);
  };
  connect("طبقه", "در ساختمان", "ساختمان");
  connect("سیت", "در طبقه", "طبقه");
  if (!nodes.has("طبقه")) connect("سیت", "در ساختمان", "ساختمان");
  const uncertain = Boolean(status && nodes.has("سیت") && nodes.has("نفر") && seatOccupancy(row[status]) !== "occupied");
  if (nodes.has("سیت")) { if (!uncertain) connect("نفر", "ثبت‌شده برای سیت", "سیت"); }
  else if (nodes.has("طبقه")) connect("نفر", "ثبت‌شده در طبقه", "طبقه");
  else connect("نفر", "ثبت‌شده در ساختمان", "ساختمان");
  connect("نفر", "در واحد", "واحد");

  // A row proves co-occurrence, not e.g. approval, payment or ownership.
  // Connect other entities to one anchor to avoid manufacturing a clique.
  const connected = new Set(pairs.flatMap(([a, , b]) => [a.key, b.key]));
  const anchor = pairs[0]?.[0] ?? nodes.values().next().value;
  if (anchor) {
    for (const node of nodes.values()) {
      if (node.key !== anchor.key && !connected.has(node.key)) pairs.push([anchor, "هم‌ردیف", node]);
    }
  }
  return { nodes: [...nodes.values()], pairs, uncertain };
}

export function codeMentions(text: string) {
  // Only exact, bounded, code-like tokens. Common words and plain numbers
  // would create false links in unrelated documents.
  const tokens = normalizeText(text).match(/[\p{L}\p{N}]+(?:[-_./][\p{L}\p{N}]+)*/gu) ?? [];
  return [...new Set(tokens.filter(t => t.length >= 2 && t.length <= 80 && /[a-z]/i.test(t) && /\d/.test(t)))];
}
