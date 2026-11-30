import { NextResponse } from "next/server";
import { documentChunks } from "@/server/analysis/tools/execute-documents";
import { sourceRepository } from "@/server/storage/local-store";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const source = await sourceRepository.get(id);
  if (!source) return NextResponse.json({ error: "فایل پیدا نشد." }, { status: 404 });
  if (new URL(request.url).searchParams.get("download") === "1") {
    const original = await sourceRepository.original(id);
    if (!original) return NextResponse.json({ error: "اصل فایل در این نسخه موجود نیست؛ آن را دوباره بارگذاری کنید." }, { status: 404 });
    return new Response(new Uint8Array(original), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(source.name)}`, "Cache-Control": "no-store" } });
  }
  const result = sourceRepository.toPublic(source);
  const params = new URL(request.url).searchParams;
  if (params.has("section")) {
    const number = Number(params.get("section"));
    const section = documentChunks(source).find(chunk => chunk.number === number);
    if (!section) return NextResponse.json({ error: "بخش مورد ارجاع پیدا نشد." }, { status: 404 });
    result.previewText = section.text;
  } else if (params.has("sheet") || params.has("row")) {
    const sheet = params.get("sheet"), line = params.get("row");
    const rows = (source.rows ?? []).filter((row, i) => (!sheet || String(row.__sheet ?? "جدول") === sheet)
      && (!line || (Number(row.__row) || i + 1) === Number(line)));
    if (line && !rows.length) return NextResponse.json({ error: "ردیف مورد ارجاع پیدا نشد." }, { status: 404 });
    result.preview = rows.slice(0, line ? 1 : 5);
    if (sheet && source.sheetColumns?.[sheet]) result.columns = source.sheetColumns[sheet];
  }
  return NextResponse.json({ source: result }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const deleted = await sourceRepository.remove(id);
  if (!deleted) return NextResponse.json({ error: "فایل پیدا نشد." }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
