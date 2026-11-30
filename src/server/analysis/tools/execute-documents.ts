import type { SourceFile } from "../../storage/types";

export function documentChunks(source: SourceFile) {
  const sections = source.sections?.length ? source.sections : [{ text: source.text ?? "", label: "متن" }];
  const chunks: Array<{ number: number; text: string; page?: number; label?: string }> = [];
  for (const section of sections) {
    for (let start = 0; start < section.text.length; start += 1400) {
      chunks.push({ number: chunks.length + 1, text: section.text.slice(start, start + 1400), page: section.page, label: section.label });
    }
  }
  return chunks;
}
