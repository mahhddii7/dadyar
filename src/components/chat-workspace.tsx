"use client";

import { ArrowUp, Database, FolderOpen, Network, FilePlus2, LoaderCircle, MessageSquareText, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { GraphExplorer } from "./graph-explorer";
import type { Citation } from "@/server/storage/types";
import { savedSeatMappings } from "./seat-analysis";
import type { SeatMappings } from "@/types/seating";
import { ChatMessage } from "@/components/chat-message";
import type { ChatMessage as ChatMessageType, ChatResponse, Source } from "@/types/app";

interface ChatWorkspaceProps {
  sources: Source[];
  selectedIds: string[];
  statusMessage: string;
  cloudModel: boolean | null;
  modelReady: boolean;
  modelIssue: string;
  onModelOutcome: (result: { ok: boolean; message: string }) => void;
  onUploadClick: () => void;
  onCitation: (ref: Citation) => void;
  onSources: () => void;
}

const prompts = [
  "از این فایل‌ها چه الگو و مشکلی در داده‌ها می‌بینی؟",
  "دو فایل انتخاب‌شده را از نظر مغایرت بررسی کن",
  "ستون‌های خالی یا ناقص کدام‌اند؟",
];

export function ChatWorkspace({ sources, selectedIds, statusMessage, cloudModel, modelReady, modelIssue, onModelOutcome, onUploadClick, onCitation, onSources }: ChatWorkspaceProps) {
  const [view, setView] = useState<"chat" | "graph">("chat");
  const [messages, setMessages] = useState<ChatMessageType[]>([]);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [testingModel, setTestingModel] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const requestController = useRef<AbortController | null>(null);
  const selected = sources.filter((source) => selectedIds.includes(source.id));

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => () => requestController.current?.abort(), []);

  function submitQuestion(value = question, ids = selectedIds, mappings?: SeatMappings, graphFocus?: string) {
    const clean = value.trim();
    if (!clean || sending || requestController.current) return;
    setError("");
    setQuestion("");
    const userMessage: ChatMessageType = { id: crypto.randomUUID(), role: "user", content: clean, sourceIds: ids };
    setMessages((current) => [...current, userMessage]);
    setSending(true);
    const controller = new AbortController();
    requestController.current = controller;
    void (async () => {
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ question: clean, sourceIds: ids, graphFocus, seatMappings: mappings ?? savedSeatMappings(ids),
            history: messages.filter(message => message.sourceIds?.length === ids.length && message.sourceIds.every(id => ids.includes(id)))
              .slice(-8).map(({ role, content, sourceIds }) => ({ role, content: content.slice(0, 4000), sourceIds })) }),
        });
        const payload = await response.json() as ChatResponse & { error?: string };
        if (!response.ok) throw new Error(payload.error || "پاسخ‌گویی انجام نشد.");
        if (payload.modelIssue || payload.usedModel) {
          onModelOutcome({ ok: !payload.modelIssue, message: payload.modelIssue || "سرویس مدل به درخواست تحلیل پاسخ داد." });
        }
        setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant", content: payload.answer, response: payload, sourceIds: ids }]);
      } catch (cause) {
        setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant", content: controller.signal.aborted ? "تحلیل متوقف شد." : cause instanceof Error ? cause.message : "پاسخ‌گویی انجام نشد." }]);
      } finally {
        requestController.current = null;
        setSending(false);
        textareaRef.current?.focus();
      }
    })();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitQuestion();
  }

  async function testConnection() {
    setTestingModel(true);
    try {
      const response = await fetch("/api/health", { method: "POST", signal: AbortSignal.timeout(65_000) });
      const payload = await response.json().catch(() => null) as { connected?: boolean; message?: string } | null;
      const connected = response.ok && payload?.connected === true;
      onModelOutcome({ ok: connected, message: payload?.message || (connected ? "مدل به تست اتصال پاسخ داد." : `تست اتصال ناموفق بود (HTTP ${response.status}).`) });
    } catch (cause) {
      onModelOutcome({ ok: false, message: cause instanceof Error && cause.name === "TimeoutError"
        ? "تست اتصال پس از ۶۵ ثانیه پاسخ نگرفت. وضعیت سرویس مدل و خروجی ترمینال برنامه را بررسی کنید."
        : "ارتباط مرورگر با برنامه برقرار نشد. بررسی کنید برنامه همچنان در حال اجرا باشد." });
    }
    finally { setTestingModel(false); }
  }

  return <main className="chat-main">
    <header className="topbar">
      <nav className="view-switch" aria-label="نمای فضای تحلیل">
        <button onClick={() => setView("chat")} aria-pressed={view === "chat"}><MessageSquareText size={16}/>گفت‌وگو</button>
        <button onClick={() => setView("graph")} aria-pressed={view === "graph"}><Network size={16}/>گراف دانش</button>
      </nav>
      <div className="topbar-right"><button className="connection-test" onClick={() => void testConnection()} disabled={testingModel || sending}>{testingModel ? "بررسی اتصال…" : "تست اتصال مدل"}</button><span title={modelIssue || statusMessage} className={`connection-pill ${modelReady ? "ready" : ""}`}><i />{statusMessage}</span><button className="mobile-upload" onClick={onSources}><FolderOpen size={16} /> منابع</button></div>
    </header>

    {!!modelIssue && <div className="model-error-banner" role="alert"><strong>جزئیات خطای مدل</strong><p>{modelIssue}</p></div>}

    {view === "graph" ? <GraphExplorer busy={sending} key={JSON.stringify(selectedIds)} ids={selectedIds} onCitation={onCitation} onUpload={onUploadClick}
      onAsk={node => { if (sending) return; setView("chat"); submitQuestion(`ارتباط‌های ${node.code} را نشان بده`, selectedIds, undefined, node.key); }} /> : <>
    <div className="conversation-scroll" ref={scrollRef}>
      {!messages.length ? <section className="welcome-panel">
        <div className="analysis-hero">
          <div className="hero-copy"><span className="hero-mark"><Sparkles size={19} /></span>
          <h1>فضای تحلیل <em>داده‌یار</em></h1>
          <p>{selected.length ? "دربارهٔ فایل‌های انتخاب‌شده سؤال بپرس یا ارتباط‌هایشان را در گراف ببین." : "فایل‌هایت را اضافه کن تا جدول‌ها، سندها و ارتباط‌های میان آن‌ها را بررسی کنی."}</p>
          <button className="welcome-upload" onClick={selected.length ? () => setView("graph") : onUploadClick}>{selected.length ? <Network size={16}/> : <FilePlus2 size={16}/>} {selected.length ? "مشاهدهٔ گراف دانش" : "افزودن فایل"}</button></div>
          <div className="hero-count"><strong>{selected.length.toLocaleString("fa-IR")}</strong><span>منبع انتخاب‌شده</span><small>{selected.reduce((n,s) => n + (s.rowCount ?? 0), 0).toLocaleString("fa-IR")} ردیف جدولی</small></div>
        </div>
        <div className="prompt-caption">برای شروع یکی از این‌ها را امتحان کنید</div>
        <div className="prompt-grid">{prompts.map((prompt, index) => <button key={prompt} onClick={() => submitQuestion(prompt)} disabled={!selected.length} className={`prompt-card p${index}`}>
          <span>{index === 0 ? "نمای کلی" : index === 1 ? "مقایسه" : "کیفیت داده"}</span><strong>{prompt}</strong><ArrowUp size={15} />
        </button>)}</div>
        {selected.length > 0 && <div className="active-files"><Database size={15} /><span>تحلیل بر اساس</span>{selected.slice(0, 3).map((source) => <b key={source.id}>{source.name}</b>)}{selected.length > 3 && <small>+{selected.length - 3}</small>}</div>}
      </section> : <section className="message-list">{messages.map((message,index) => <ChatMessage busy={sending} onSeatApply={mapping => submitQuestion(messages[index-1]?.content, message.response?.sources.map(s => s.id), mapping)} key={message.id} message={message} onCitation={onCitation} />)}
        {sending && <div className="thinking-row"><span className="thinking-icon"><LoaderCircle className="spin" size={16} /></span><div><strong>در حال تحلیل فایل‌ها</strong><small>بررسی شواهد و اجرای محاسبات ممکن است چند مرحله طول بکشد.</small></div><button className="icon-button" onClick={() => requestController.current?.abort()}>توقف</button></div>}
      </section>}
    </div>

    <footer className="composer-area">
      {!!error && <div className="composer-error">{error}</div>}
      <form className="composer" onSubmit={handleSubmit}>
        <textarea ref={textareaRef} maxLength={2000} value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); handleSubmit(event as unknown as FormEvent<HTMLFormElement>); } }} placeholder={selected.length ? "سؤالتان را دربارهٔ فایل‌های انتخاب‌شده بنویسید…" : "دربارهٔ داده‌یار بپرسید؛ برای تحلیل، فایل انتخاب کنید"} rows={1} aria-label="متن سؤال" />
        <div className="composer-bottom"><span>Enter برای ارسال · Shift + Enter برای خط جدید</span><button type="submit" disabled={!question.trim() || sending} aria-label="ارسال سؤال"><ArrowUp size={18} /></button></div>
      </form>
      <p className="privacy-note">{cloudModel === null ? "وضعیت سرویس مدل در حال بررسی است." : cloudModel ? "برای پاسخ، پرسش و گزیده‌های مرتبط به سرویس ابری تنظیم‌شده فرستاده می‌شوند." : "فایل‌ها در همین محیط محلی پردازش و داده‌های استخراج‌شده در پوشهٔ پروژه ذخیره می‌شوند."} {statusMessage.includes("تحلیل پایه") ? "برای فهم پرسش‌های متنی، مدل زبانی لازم است." : ""}</p>
    </footer></>}
  </main>;
}
