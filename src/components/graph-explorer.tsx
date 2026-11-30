"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CornerDownLeft, FileText, Network, Search } from "lucide-react";
import type { Citation } from "@/server/storage/types";
import type { GraphNode, GraphView } from "@/types/graph";
import { GraphCanvas, kindColor } from "./graph-canvas";

const fmt = (n: number) => n.toLocaleString("fa-IR");
type Props = { ids: string[]; onCitation: (ref: Citation) => void; onAsk: (node: GraphNode) => void; onUpload: () => void; busy: boolean };

function RefButton({ item, onClick }: { item: Citation; onClick: (r: Citation) => void }) {
  return <button className="kg-ref" onClick={() => onClick(item)}><FileText size={13} /><bdi>{item.sourceName}</bdi>
    <span>{item.rowNumber ? "ردیف " + fmt(item.rowNumber) : "بخش " + fmt(item.sectionNumber ?? 1)}</span></button>;
}

export function GraphExplorer({ ids, onCitation, onAsk, onUpload, busy }: Props) {
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [trail, setTrail] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [response, setResponse] = useState<{ key: string; graph?: GraphView; error?: string }>();
  const body = JSON.stringify({ sourceIds: ids, search, focus: trail.at(-1) });
  const key = refresh + ":" + body;
  const hasSources = ids.length > 0;
  useEffect(() => {
    if (!hasSources) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const r = await fetch("/api/graph", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: controller.signal });
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || "خواندن گراف انجام نشد.");
        const graph: GraphView = await r.json();
        if (!controller.signal.aborted) setResponse({ key, graph });
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ key, error: error instanceof Error ? error.message : "گراف در دسترس نیست." });
      }
    })();
    return () => controller.abort();
  }, [body, key, hasSources]);
  const view = response?.key === key ? response.graph : undefined;
  const error = response?.key === key ? response.error : "";
  const focus = view?.nodes.find(n => n.key === view.focus);
  function select(node: GraphNode) { if (trail.at(-1) !== node.key) setTrail(prev => [...prev.slice(-19), node.key]); }
  function reset() { setTrail([]); setTerm(""); setSearch(""); }

  return <section className="kg-panel" aria-label="گراف دانش">
    <header className="kg-heading"><div><span className="kg-heading-icon"><Network size={20}/></span><h1>گراف دانش</h1></div>
      {view && <p>{fmt(view.totals.nodes)} موجودیت <span>·</span> {fmt(view.totals.links)} رابطه</p>}</header>
    {!hasSources ? <div className="kg-empty"><Network size={32}/><h2>فایل‌های مرتبط را انتخاب کن</h2><p>ستون‌های شناسه در فایل‌ها، ارتباط میان موجودیت‌ها را مشخص می‌کنند.</p><button onClick={onUpload}>افزودن فایل</button></div> : <>
      <form className="kg-tools" onSubmit={e => { e.preventDefault(); setTrail([]); setSearch(term.trim()); }}>
        <label><Search size={17}/><input maxLength={200} aria-label="نام یا شناسهٔ موجودیت" placeholder="جست‌وجوی نام یا شناسه…" value={term} onChange={e => setTerm(e.target.value)}/></label>
        <button type="submit">جست‌وجو</button>
        {!!trail.length && <button type="button" onClick={() => setTrail(t => t.slice(0,-1))}><ArrowRight size={13}/>بازگشت</button>}
        {(search || trail.length > 0) && <button type="button" onClick={reset}>نمای کلی</button>}
      </form>
      {error ? <div className="kg-empty" role="alert">{error}<button onClick={() => setRefresh(n => n + 1)}>تلاش مجدد</button></div>
        : !view ? <p className="kg-loading" role="status">در حال خواندن ارتباط‌های فایل‌ها…</p>
        : <>
          <div className="kg-layout"><div className="kg-board">
            {view.nodes.length ? <GraphCanvas view={view} onSelect={select}/> : <p className="kg-no-nodes">{search ? "موجودیتی با این نام یا شناسه پیدا نشد." : "در فایل‌های انتخاب‌شده شناسهٔ قابل اتصال پیدا نشد."}</p>}
            <div className="kg-legend">{[...new Set(view.nodes.map(n => n.kind))].map(kind => <span key={kind}><i style={{background: kindColor(kind)}}/>{kind}</span>)}</div>
          </div><aside className="kg-inspector">
            <h2>{focus ? focus.kind : "موجودیت‌ها"}</h2>
            {focus ? <><strong className="kg-focus">{focus.label}</strong><code>{focus.code}</code>
              <RefButton item={focus.citation} onClick={onCitation}/>
              <button className="kg-ask" disabled={busy} onClick={() => onAsk(focus)}>بررسی در گفت‌وگو <CornerDownLeft size={14}/></button>
              <h3>رابطه‌های مستقیم</h3>
              {view.links.filter(e => e.from === focus.key || e.to === focus.key).map(e => {
                const other = view.nodes.find(n => n.key === (e.from === focus.key ? e.to : e.from))!;
                return <div className="kg-edge" key={JSON.stringify([e.from,e.relation,e.to])}>
                  <button className="kg-related" onClick={() => select(other)}>{other.kind} · {other.label}</button>
                  <small>{view.nodes.find(n => n.key === e.from)?.label} · {e.relation} · {view.nodes.find(n => n.key === e.to)?.label}</small>
                  {e.citations.map(r => <RefButton key={r.sourceId + r.sheet} item={r} onClick={onCitation}/>)}
                </div>;
              })}
              {view.documents.length > 0 && <h3>اشاره در سند</h3>}{view.documents.map(r => <RefButton key={r.sourceId + ":" + r.sectionNumber + ":" + r.excerpt} item={r} onClick={onCitation}/>)}
            </> : <>{view.nodes.length > 0 && <p>برای دیدن مسیر و منبع، یک گره را انتخاب کن.</p>}
              {view.nodes.map(n => <button className="kg-list-node" key={n.key} onClick={() => select(n)}><i style={{background: kindColor(n.kind)}}/>{n.label}<small>{n.kind}</small></button>)}</>}
          </aside></div>
          {view.more && <p className="kg-scope">نمایش محدود به {fmt(view.nodes.length)} موجودیت و {fmt(view.links.length)} رابطه است. با جست‌وجو یا انتخاب گره، بخش دیگری را باز کن.</p>}
          {view.notices.map(n => <p key={n} className="kg-scope">{n}</p>)}
        </>}
    </>}
  </section>;
}
