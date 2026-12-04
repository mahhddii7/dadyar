import type { ChatMessage } from "./provider";
import { ProviderFailure } from "./http";

export const defaultLocalModel = "qwen2.5vl:7b";

export function localContextSize() {
  const value = Number(process.env.OLLAMA_NUM_CTX ?? 8192);
  if (!Number.isInteger(value) || value < 4096 || value > 65536) return 8192;
  return value;
}

// Shrink structured previews by whole fields/rows so the JSON stays valid.
// Computations and the report retain their complete data on the server.
function compact(value: unknown, limit: number, field = ""): unknown {
  if (Array.isArray(value)) {
    const count = field === "previousConversation" ? 2 : field === "tables" || field === "documents" ? 30
      : ["columns", "statistics"].includes(field) ? Math.max(8, limit * 2) : limit;
    const subset = field === "previousConversation" ? value.slice(-count) : value.slice(0, count);
    return subset.map(entry => compact(entry, limit, field));
  }
  if (typeof value === "object" && value) {
    const out: Record<string, unknown> = Object.create(null);
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith("__")) continue;
      out[key] = compact(item, limit, key);
      if (Array.isArray(item) && Array.isArray(out[key]) && item.length > (out[key] as unknown[]).length) {
        out[key + "Total"] = item.length;
      }
    }
    return out;
  }
  if (typeof value === "string" && !["question", "id", "datasetId", "columns", "sourceId", "reusableDatasetId"].includes(field)) {
    const max = field === "text" || field === "content" ? limit * 140 : 220;
    return value.length > max ? value.slice(0, max) + "…" : value;
  }
  return value;
}

export function fitLocalMessages(messages: ChatMessage[]): ChatMessage[] {
  // Estimate conservatively and reserve generation space. Runtime tokenization
  // depends on the exact model. Never silently drop the question or system rules.
  const budget = (localContextSize() - 2304) * 1.8;
  // Retain every computed observation once, without replaying repeated model
  // plans/invalid answers. The original question and the latest repair survive.
  let input = messages;
  if (messages.length > 3) {
    const results = new Map<string, unknown>();
    let validationError: unknown;
    let instruction: unknown;
    for (const message of messages.slice(2)) {
      if (message.role !== "user") continue;
      try {
        const body = JSON.parse(message.content);
        for (const result of body.toolResults ?? []) results.set(result.id ?? JSON.stringify(result), result);
        if (body.validationError) validationError = body.validationError;
        if (body.instruction) instruction = body.instruction;
      } catch { /* Keep non-JSON conversations unchanged below. */ }
    }
    if (results.size || validationError || instruction) input = [messages[0], messages[1], {
      role: "user", content: JSON.stringify({ toolResults: [...results.values()], validationError, instruction }),
    }];
  }
  for (const limit of [10, 5, 2, 1]) {
    const fitted = input.map((message, i) => {
      if (!i || message.role !== "user") return message;
      try {
        const data = JSON.parse(message.content);
        return { ...message, content: JSON.stringify(compact(data, limit)) };
      } catch { return message; }
    });
    if (fitted.reduce((size, m) => size + Buffer.byteLength(m.content) + 20, 0) <= budget) return fitted;
  }
  throw new ProviderFailure("سؤال و شواهد در حافظهٔ متنی مدل محلی جا نشدند. فایل یا ستون مورد پرسش را مشخص‌تر کنید.");
}
