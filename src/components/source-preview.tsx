"use client";

import { FileSpreadsheet, FileText, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Citation } from "@/server/storage/types";
import type { Source } from "@/types/app";

export function SourcePreview({ source, loading, target, onClose }: { source: Source | null; target: Citation | null; loading: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  if (!source && !loading) return null;
  return <dialog ref={dialog} className="preview-dialog" aria-label="پیش‌نمایش فایل مرجع" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="preview-modal">
      <header className="preview-header">
        <div className={`source-icon ${source?.kind ?? "table"}`}>{source?.kind === "document" ? <FileText size={17} /> : <FileSpreadsheet size={17} />}</div>
        <div><strong>{source?.name ?? "در حال بارگذاری پیش‌نمایش"}</strong><small>{source?.kind === "table" ? `${(source.rowCount ?? 0).toLocaleString("fa-IR")} ردیف · ${(source.columns ?? []).length} ستون` : "متن استخراج‌شده"}</small></div>
        <button className="icon-button" onClick={onClose} aria-label="بستن"><X size={18} /></button>
      </header>
      {target && <p className="reference-location">{[target.sheet, target.rowNumber && "ردیف " + target.rowNumber.toLocaleString("fa-IR"), target.sectionNumber && "بخش " + target.sectionNumber.toLocaleString("fa-IR"), target.page && "صفحه " + target.page.toLocaleString("fa-IR")].filter(Boolean).join(" · ")}</p>}
      {source?.hasOriginal && <a className="original-download" href={`/api/files/${source.id}?download=1`}>دریافت اصل فایل مرجع</a>}
      {source?.extraction?.complete === false && <p className="warning-banner">استخراج این فایل کامل یا قابل تأیید نیست؛ جزئیات هشدار را بررسی کنید.</p>}
      {loading ? <div className="preview-loading"><LoaderCircle className="spin" />در حال آماده‌سازی پیش‌نمایش</div> : source?.kind === "table" && !target?.sectionNumber ? <>
        {source.warnings?.map((warning) => <p className="warning-banner" key={warning}>{warning}</p>)}
        <div className="table-wrap preview-table"><table><thead><tr>{(source.columns ?? []).map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>
          {(source.preview ?? []).map((row, index) => <tr key={index}>{(source.columns ?? []).map((column) => <td key={column}>{row[column] === null || row[column] === undefined ? "—" : String(row[column])}</td>)}</tr>)}
        </tbody></table></div>
        <div className="preview-footnote">{target?.rowNumber ? "ردیف مورد استفاده در پاسخ" : "نمونهٔ پنج ردیف نخست"}</div>
      </> : <><div className="document-warnings">{source?.warnings?.map((warning) => <p className="warning-banner" key={warning}>{warning}</p>)}</div><div className="document-preview">{source?.previewText || "پیش‌نمایش متنی در دسترس نیست."}</div></>}
    </section>
  </dialog>;
}
