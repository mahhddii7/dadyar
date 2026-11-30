"use client";
import { Fragment } from "react";

export function AnswerText({ text, onEvidence }: { text: string; onEvidence: (id: string) => void }) {
  return <div className="message-content answer-text">{text.split(/\n+/u).filter(Boolean).map((line,i) => {
    const heading = /^#{1,3}\s/.test(line);
    const body = line.replace(/^#{1,3}\s+/u, "").replace(/^[-*]\s+/u, "• ");
    const Tag = heading ? "h3" : "p";
    return <Tag key={i}>{body.split(/(\*\*[^*\n]+\*\*|\[R\d+\])/gu).map((part,j) =>
      part.startsWith("**") ? <strong key={j}>{part.slice(2,-2)}</strong>
        : /^\[R\d+\]$/.test(part) ? <button key={j} className="inline-evidence" aria-label={"مشاهدهٔ شاهد " + part} onClick={() => onEvidence(part.slice(1,-1))}>{part}</button>
        : <Fragment key={j}>{part}</Fragment>)}</Tag>;
  })}</div>;
}
