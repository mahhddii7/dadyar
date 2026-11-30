"use client";
import { useMemo } from "react";
import type { GraphNode, GraphView } from "@/types/graph";

const colors = ["#8cf1c7", "#9fbcff", "#e5b1fa", "#ffd593", "#80d8e8", "#f59fb7"];
export function kindColor(kind: string) {
  const categories = ["ساختمان", "طبقه", "سیت", "نفر", "واحد", "رکورد"];
  const i = categories.indexOf(kind);
  return colors[i >= 0 ? i : Array.from(kind).reduce((sum, c) => sum + c.charCodeAt(0), 0) % colors.length];
}

// Deterministic layout for a small, bounded neighbourhood. The seed order is
// stable across re-renders; related nodes attract while labels keep apart.
function positions(view: GraphView) {
  const count = view.nodes.length;
  const points = view.nodes.map((node, i) => {
    const angle = i * 2.39996;
    const radius = Math.sqrt((i + 0.5) / count);
    return { key: node.key, x: 360 + Math.cos(angle) * radius * 270, y: 230 + Math.sin(angle) * radius * 165 };
  });
  const byKey = new Map(points.map(p => [p.key, p]));
  const springs = view.links.map(e => [byKey.get(e.from)!, byKey.get(e.to)!]);
  for (let step = 0; step < 110; step++) {
    for (let i = 0; i < count; i++) {
      const a = points[i];
      for (let j = i + 1; j < count; j++) {
        const b = points[j], dx = a.x - b.x, dy = a.y - b.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const force = Math.min(6, 3300 / distance ** 2) / distance;
        a.x += dx * force; a.y += dy * force; b.x -= dx * force; b.y -= dy * force;
      }
    }
    for (const [a, b] of springs) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const force = (distance - 113) * .027 / distance;
      a.x += dx * force; a.y += dy * force; b.x -= dx * force; b.y -= dy * force;
    }
    for (const p of points) {
      p.x = Math.min(660, Math.max(60, p.x + (360 - p.x) * .007));
      p.y = Math.min(396, Math.max(40, p.y + (215 - p.y) * .007));
      if (p.key === view.focus) { p.x = 360; p.y = 215; }
    }
  }
  return byKey;
}

export function GraphCanvas({ view, onSelect }: { view: GraphView; onSelect: (node: GraphNode) => void }) {
  const coords = useMemo(() => positions(view), [view]);
  return <svg className="knowledge-canvas" viewBox="0 0 720 440" role="group" aria-label="شبکهٔ ارتباط موجودیت‌ها">
    <defs><pattern id="kg-grid" width="19" height="19" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".9" fill="#799595" opacity=".36" /></pattern></defs>
    <rect width="720" height="440" fill="url(#kg-grid)" />
    {view.links.map(link => {
      const a = coords.get(link.from)!, b = coords.get(link.to)!;
      return <line key={JSON.stringify([link.from, link.relation, link.to])} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
        stroke={link.from === view.focus || link.to === view.focus ? "#83b5ac" : "#41605f"} strokeWidth="1.6"
        strokeDasharray={link.relation === "هم‌ردیف" ? "5 4" : undefined}><title>{link.relation}</title></line>;
    })}
    {view.nodes.map(node => {
      const point = coords.get(node.key)!, color = kindColor(node.kind), active = node.key === view.focus;
      return <g key={node.key} transform={`translate(${point.x} ${point.y})`} role="button" tabIndex={0} className="kg-node"
        aria-label={node.kind + " " + node.label + " " + node.code} onClick={() => onSelect(node)}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(node); } }}>
        <title>{node.kind} · {node.label} · {node.code}</title>
        <circle r={active ? 19 : 15} fill={color} fillOpacity=".14" stroke={color} strokeOpacity={active ? 1 : .4} />
        <circle r={active ? 7 : 5} fill={color} />
        <text y="34" textAnchor="middle" direction={/[\u0600-\u06ff]/u.test(node.label) ? "rtl" : "ltr"}>{node.label.length > 17 ? node.label.slice(0,16) + "…" : node.label}</text>
      </g>;
    })}
  </svg>;
}
