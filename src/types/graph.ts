import type { Citation } from "@/server/storage/types";

export interface GraphNode {
  key: string;
  kind: string;
  code: string;
  label: string;
  citation: Citation;
}

export interface GraphLink {
  from: string;
  to: string;
  relation: string;
  citations: Citation[];
}

export interface GraphView {
  nodes: GraphNode[];
  links: GraphLink[];
  focus: string | null;
  more: boolean;
  totals: { nodes: number; links: number };
  notices: string[];
  documents: Citation[];
}

export interface GraphRequest {
  sourceIds: string[];
  search?: string;
  focus?: string;
}
