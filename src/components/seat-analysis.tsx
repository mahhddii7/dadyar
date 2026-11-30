"use client";

import { useState } from "react";
import type { Citation } from "@/server/storage/types";
import { seatFields, type SeatField, type SeatMapping, type SeatMappings, type SeatReport } from "@/types/seating";

export function savedSeatMappings(ids: string[]) {
  const saved: SeatMappings = {};
  for (const id of ids) {
    try {
      const value = JSON.parse(localStorage.getItem("dadyar.seat." + id) || "null");
      if (value?.mode === "seats" || value?.mode === "counts") saved[id] = value;
      const sheets = JSON.parse(localStorage.getItem("dadyar.seat.sheets." + id) || "{}") as Record<string, SeatMapping>;
      for (const [suffix, mapping] of Object.entries(sheets)) {
        if (/^T[1-9]\d*$/.test(suffix) && (mapping?.mode === "seats" || mapping?.mode === "counts")) saved[id + ":" + suffix] = mapping;
      }
    } catch { /* A missing browser setting leaves automatic detection active. */ }
  }
  return saved;
}

export function SeatAnalysis({ report, busy, onApply, onCitation }: {
  report: SeatReport; busy: boolean; onApply: (mappings: SeatMappings) => void; onCitation: (ref: Citation) => void;
}) {
  const [mappings, setMappings] = useState<SeatMappings>(() => Object.fromEntries(report.sources.map(s => [s.mappingKey,s.mapping])));
  function update(id: string, change: Partial<SeatMapping>) {
    setMappings(m => ({ ...m, [id]: { ...m[id], ...change } }));
  }
  function apply() {
    try {
      const groups = new Map<string, Record<string, SeatMapping>>();
      for (const [key, mapping] of Object.entries(mappings)) {
        const [id, sheet] = key.split(":");
        if (!sheet) localStorage.setItem("dadyar.seat." + id, JSON.stringify(mapping));
        else {
          if (!groups.has(id)) groups.set(id, {});
          groups.get(id)![sheet] = mapping;
        }
      }
      for (const [id, sheets] of groups) localStorage.setItem("dadyar.seat.sheets." + id, JSON.stringify(sheets));
    } catch { /* The current request can use the new mappings without browser storage. */ }
    onApply(mappings);
  }
  const fmt = (n: number) => n.toLocaleString("fa-IR");
  return <div className="seat-analysis">
    {report.capacity !== undefined && report.demand !== undefined && <div className="seat-kpis">
      {[[report.capacity,"سیت قابل استفاده"],[report.demand,"سیت مورد نیاز"],[report.capacity-report.demand,"مازاد ظرفیت"]].map(([n,title]) => <div key={title}><strong>{fmt(Number(n))}</strong><small>{title}</small></div>)}
    </div>}
    {report.scenarios.filter(s => s.steps.length > 0).map(s => <section key={s.label}>
      <h3>{s.label}</h3>
      <div className="table-wrap"><table><thead><tr><th>مرحله</th><th>مکان</th><th>ظرفیت واگذارشده در مرحله</th><th>ظرفیت باقی‌مانده</th><th>سیت مازاد</th></tr></thead>
        <tbody>{s.steps.map((step,i) => <tr key={i}><td>{fmt(i+1)}</td><td><button type="button" className="place-citation" onClick={() => onCitation(step.citation)} title="مشاهدهٔ ردیف مرجع">{step.place}</button></td><td>{fmt(step.released)}</td><td>{fmt(step.remaining)}</td><td>{fmt(step.spare)}</td></tr>)}</tbody>
      </table></div>
      {s.next && <p>اگر بعد از این مراحل «{s.next.place}» را هم واگذار کنید، {fmt(s.next.shortfall)} سیت کم می‌آید.</p>}
    </section>)}
    <details className="seat-settings"><summary>بررسی و تنظیم ستون‌های محاسبه</summary>
      {report.sources.map(source => {
        const id = source.mappingKey;
        const title = source.id === id ? source.name : source.name + " / " + source.sheet;
        const m = mappings[id];
        if (source.role === "people_roster") return <fieldset key={id}><legend>{title}</legend><p>شناسه‌های نفرات برای محاسبهٔ تقاضا با تخصیص‌های سیت تطبیق داده می‌شوند.</p></fieldset>;
        if (source.role === "building_lookup") return <fieldset key={id}><legend>{title}</legend><p>این فایل فقط برای نمایش نام ساختمان و طبقه استفاده شده و ظرفیت آن دوباره شمرده نمی‌شود.</p></fieldset>;
        if (source.role === "supporting" && !report.issue) return <fieldset key={id}><legend>{title}</legend><p>این فایل ستون‌های ظرفیت یا فهرست سیت قابل محاسبه ندارد و در جمع ظرفیت وارد نمی‌شود.</p></fieldset>;
        const fields: SeatField[] = m.mode === "counts" ? ["building","floor","capacity","people","free"] : ["building","floor","seat","status","occupant"];
        return <fieldset key={id}><legend>{title}</legend>
          <label>هر ردیف نشان‌دهنده چیست؟<select value={m.mode} onChange={e => update(id,{ mode: e.target.value as SeatMapping["mode"] })}>
            <option value="counts">یک گروه با تعداد قابل جمع</option><option value="seats">یک صندلی مستقل</option>
          </select></label>
          {fields.map(f => <label key={f}>{seatFields[f]}<select value={m[f] ?? ""} onChange={e => update(id,{ [f]: e.target.value || undefined })}>
            <option value="">انتخاب نشده</option>{source.columns.map(c => <option key={c}>{c}</option>)}
          </select></label>)}
        </fieldset>;
      })}
      <button disabled={busy} type="button" onClick={apply}>ذخیره ستون‌ها و محاسبه مجدد</button>
    </details>
  </div>;
}
