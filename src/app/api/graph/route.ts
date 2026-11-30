import { NextResponse } from "next/server";
import { z } from "zod";
import { sourceRepository } from "@/server/storage/local-store";
import { selectedGraph } from "@/server/graph/store";
import { graphView } from "@/server/graph/read";

export const runtime = "nodejs";
const input = z.object({
  sourceIds: z.array(z.string().uuid()).min(1).max(30),
  search: z.string().max(200).optional(),
  focus: z.string().max(8000).optional(),
}).strict();

export async function POST(request: Request) {
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "منابع یا عبارت جست‌وجوی گراف معتبر نیست." }, { status: 400 });
  const { sourceIds, ...options } = parsed.data;
  const sources = await sourceRepository.getMany(sourceIds);
  if (sources.length !== new Set(sourceIds).size) return NextResponse.json({ error: "یکی از فایل‌های انتخاب‌شده دیگر موجود نیست." }, { status: 404 });
  return NextResponse.json(graphView(selectedGraph(sources), options), { headers: { "Cache-Control": "no-store" } });
}
