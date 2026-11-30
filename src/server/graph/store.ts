import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDatasets } from "../analysis/tools/datasets";
import { documentChunks } from "../analysis/tools/execute-documents";
import { normalizeText } from "../analysis/values";
import type { SourceFile } from "../storage/types";
import { codeMentions, graphFields, rowFacts } from "./entities";

const connections = new Map<string, DatabaseSync>();
const version = "1";
// On a laptop, bound the optional relationship index independently of the
// complete input retained for calculations. Only whole rows are indexed.
const entryBudget = 500_000;
const dbPath = () => path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || "./data", "knowledge.sqlite");

function database() {
  const filename = dbPath();
  const existing = connections.get(filename);
  if (existing) return existing;
  mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS removed_sources (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS graph_sources (
      id TEXT PRIMARY KEY, stamp TEXT NOT NULL, notices TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS observations (
      src TEXT NOT NULL REFERENCES graph_sources(id) ON DELETE CASCADE,
      sheet TEXT NOT NULL, line INTEGER NOT NULL, entity TEXT NOT NULL,
      kind TEXT NOT NULL, code TEXT NOT NULL, norm TEXT NOT NULL, label TEXT NOT NULL, search TEXT NOT NULL,
      PRIMARY KEY(src, sheet, line, entity)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS obs_entity ON observations(entity,src);
    CREATE INDEX IF NOT EXISTS obs_code ON observations(norm,src,entity);
    CREATE TABLE IF NOT EXISTS links (
      src TEXT NOT NULL REFERENCES graph_sources(id) ON DELETE CASCADE,
      sheet TEXT NOT NULL, line INTEGER NOT NULL, a TEXT NOT NULL, rel TEXT NOT NULL, b TEXT NOT NULL,
      PRIMARY KEY(src,sheet,line,a,rel,b)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS links_from ON links(a,src);
    CREATE INDEX IF NOT EXISTS links_to ON links(b,src);
    CREATE TABLE IF NOT EXISTS mentions (
      src TEXT NOT NULL REFERENCES graph_sources(id) ON DELETE CASCADE,
      section INTEGER NOT NULL, page INTEGER, code TEXT NOT NULL,
      PRIMARY KEY(src,section,code)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS mention_code ON mentions(code,src);
  `);
  connections.set(filename, db);
  return db;
}

function indexSource(db: DatabaseSync, source: SourceFile) {
  const stamp = version + ":" + (source.contentHash || source.uploadedAt);
  const prior = db.prepare("SELECT stamp FROM graph_sources WHERE id=?");
  if (prior.get(source.id)?.stamp === stamp) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (db.prepare("SELECT 1 FROM removed_sources WHERE id=?").get(source.id)) throw new Error("فایل در زمان تحلیل حذف شد. منابع را دوباره انتخاب کنید.");
    if (prior.get(source.id)?.stamp !== stamp) {
      db.prepare("DELETE FROM graph_sources WHERE id=?").run(source.id);
      db.prepare("INSERT INTO graph_sources VALUES(?,?,?)").run(source.id, stamp, "[]");
      const notices = new Set<string>();
      if (source.extraction?.complete === false) notices.add("استخراج این فایل کامل نیست.");
      const insertNode = db.prepare("INSERT OR IGNORE INTO observations VALUES(?,?,?,?,?,?,?,?,?)");
      const insertLink = db.prepare("INSERT OR IGNORE INTO links VALUES(?,?,?,?,?,?)");
      const insertMention = db.prepare("INSERT OR IGNORE INTO mentions VALUES(?,?,?,?)");
      let entries = 0;
      for (const table of createDatasets([source]).values()) {
        const { fields, issues, status } = graphFields(table.columns, table.id);
        const sheet = table.citations[0].sheet!;
        issues.forEach(issue => notices.add(sheet + " · " + issue));
        if (!fields.length) {
          notices.add(`«${sheet}» ستون شناسهٔ مشخصی ندارد. محاسبات جدولی آن در گفت‌وگو در دسترس است.`);
          continue;
        }
        let conflicts = 0;
        for (const [index, row] of table.rows.entries()) {
          const { nodes, pairs, uncertain } = rowFacts(fields, row, table.id, status);
          if (uncertain) conflicts++;
          entries += nodes.length + pairs.length;
          if (entries > entryBudget) break;
          const line = Number(row.__row) || index + 1;
          for (const n of nodes) insertNode.run(source.id, sheet, line, n.key, n.kind, n.code, normalizeText(n.code), n.label, normalizeText(n.label));
          for (const [a, rel, b] of pairs) insertLink.run(source.id, sheet, line, a.key, rel, b.key);
        }
        if (conflicts) notices.add(`«${sheet}» در ${conflicts.toLocaleString("fa-IR")} ردیف، شناسهٔ نفر با وضعیت سیت سازگار یا قابل تأیید نبود. این ردیف‌ها تخصیص را اثبات نمی‌کنند.`);
        if (entries > entryBudget) break;
      }
      if ((source.text || source.sections?.length) && entries <= entryBudget) {
        for (const chunk of documentChunks(source)) {
          const codes = codeMentions(chunk.text);
          entries += codes.length;
          if (entries > entryBudget) break;
          for (const code of codes) insertMention.run(source.id, chunk.number, chunk.page ?? null, code);
        }
      }
      if (entries > entryBudget) notices.add("بخشی از رابطه‌ها به سقف نمایه رسید. برای آمار کامل از تحلیل جدول استفاده کنید.");
      db.prepare("UPDATE graph_sources SET notices=? WHERE id=?").run(JSON.stringify([...notices]), source.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function selectedGraph(sources: SourceFile[]) {
  const db = database();
  for (const source of sources) indexSource(db, source);
  return { db, ids: JSON.stringify(sources.map(s => s.id)), names: new Map(sources.map(s => [s.id, s.name])) };
}
export type GraphScope = ReturnType<typeof selectedGraph>;

export function removeGraphSource(id: string) {
  const db = database();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT OR IGNORE INTO removed_sources VALUES(?)").run(id);
    db.prepare("DELETE FROM graph_sources WHERE id=?").run(id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
