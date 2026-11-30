import "server-only";
import { fetchModel, ProviderFailure } from "./http";
import { defaultLocalModel, fitLocalMessages, localContextSize } from "./local";

export interface ModelStatus {
  provider: "ollama" | "openai-compatible" | "none";
  model: string | null;
  available: boolean;
  message: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

function providerName(): ModelStatus["provider"] {
  const value = (process.env.AI_PROVIDER || "openai-compatible").toLowerCase();
  if (value === "openai-compatible") return value;
  if (value === "none") return value;
  return "ollama";
}

export async function getModelStatus(): Promise<ModelStatus> {
  const provider = providerName();
  if (provider === "none") return { provider, model: null, available: false, message: "مدل زبانی غیرفعال است؛ تحلیل‌های عددی پایه همچنان در دسترس‌اند." };
  if (provider === "openai-compatible") {
    const model = process.env.AI_MODEL?.trim() || null;
    const available = Boolean(process.env.AI_API_KEY?.trim() && model);
    return {
      provider,
      model,
      available,
      message: available ? "کلید و نام مدل تنظیم شده‌اند؛ اتصال با اولین درخواست بررسی می‌شود." : "کلید API و نام دقیق مدل را در فایل .env.local تنظیم کنید.",
    };
  }
  const baseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
  try {
    const response = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1800), cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json() as { models?: Array<{ name: string }> };
    const model = process.env.OLLAMA_MODEL?.trim() || defaultLocalModel;
    const installed = payload.models?.some((item) => item.name === model || (!model.includes(":") && item.name === model + ":latest")) ?? false;
    return {
      provider,
      model,
      available: installed,
      message: installed ? `مدل محلی ${model} آماده است.` : `Ollama در دسترس است، اما مدل ${model} نصب نشده؛ آن را دریافت کنید یا نام مدل را در تنظیمات تغییر دهید.`,
    };
  } catch {
    return { provider, model: process.env.OLLAMA_MODEL || defaultLocalModel, available: false, message: "Ollama پیدا نشد؛ تحلیل عددی پایه کار می‌کند و برای پرسش‌های متنی باید Ollama را اجرا کنید." };
  }
}

export function modelErrorMessage(error: unknown) {
  if (error instanceof ProviderFailure) return error.message;
  if (error instanceof Error && ["TimeoutError","AbortError"].includes(error.name)) return "زمان پاسخ‌گویی مدل به پایان رسید.";
  const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
  if (["SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT", "CERT_HAS_EXPIRED"].includes(cause?.code ?? "")) {
    return "گواهی TLS سرویس قابل تأیید نیست. گواهی ریشهٔ معتبر سازمان را در Node تنظیم کنید (NODE_EXTRA_CA_CERTS) یا تنظیم اعتماد سیستم را بررسی کنید؛ اعتبارسنجی TLS را خاموش نکنید.";
  }
  if (error instanceof TypeError) return "ارتباط شبکه با سرویس مدل برقرار نشد. آدرس سرویس و شبکه را بررسی کنید.";
  return "پاسخ سرویس مدل قابل خواندن نبود.";
}

export async function requestModel(messages: ChatMessage[], jsonMode = false, parentSignal?: AbortSignal, format?: object): Promise<string> {
  const provider = providerName();
  const signal = AbortSignal.any([AbortSignal.timeout(provider === "ollama" && jsonMode ? 120_000 : 60_000), ...(parentSignal ? [parentSignal] : [])]);
  if (provider === "none") throw new ProviderFailure("مدل زبانی غیرفعال است.");
  if (provider === "openai-compatible") {
    if (!process.env.AI_API_KEY) throw new ProviderFailure("AI_API_KEY تنظیم نشده است.");
    const baseUrl = (process.env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
    const model = process.env.AI_MODEL?.trim();
    if (!model) throw new ProviderFailure("AI_MODEL تنظیم نشده است؛ نام دقیق مدل را از پنل سرویس‌دهنده وارد کنید.");
    const response = await fetchModel(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.AI_API_KEY}` },
      body: JSON.stringify({ model, messages, ...(jsonMode && process.env.AI_JSON_MODE === "true" ? { response_format: { type: "json_object" } } : {}) }),
      signal,
    });
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new ProviderFailure("مدل پاسخی برنگرداند.");
    return content;
  }

  const baseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
  const response = await fetchModel(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || defaultLocalModel,
      messages: jsonMode ? fitLocalMessages(messages) : messages,
      stream: false,
      ...(jsonMode ? { format: format ?? "json" } : {}),
      options: { temperature: 0.1, num_ctx: localContextSize(), num_predict: jsonMode ? 1024 : 64 },
    }),
    signal,
  });
  const payload = await response.json() as { message?: { content?: string }; done_reason?: string };
  if (payload.done_reason === "length") throw new ProviderFailure("پاسخ مدل به سقف خروجی رسید. دامنهٔ سؤال را محدودتر کنید.");
  if (!payload.message?.content) throw new ProviderFailure("مدل پاسخی برنگرداند.");
  return payload.message.content;
}
