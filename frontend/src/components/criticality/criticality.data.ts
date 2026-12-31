import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";

export type Zone = "GREEN" | "YELLOW" | "ORANGE" | "RED";

export const ZONES: Record<
  Zone,
  { label: string; bg: string; color: string; rank: number }
> = {
  RED: { label: "Critique", bg: "#FEE2E2", color: "#991B1B", rank: 4 },
  ORANGE: { label: "Élevé", bg: "#FFEDD5", color: "#9A3412", rank: 3 },
  YELLOW: { label: "Modéré", bg: "#FEF9C3", color: "#854D0E", rank: 2 },
  GREEN: { label: "Faible", bg: "#DCFCE7", color: "#166534", rank: 1 },
};

export interface CriticalityDoc {
  id: string;
  title: string | null;
  source: string | null;
  url: string | null;
  published_at: string | null;
  craap: number | null;
  missing: string[];
  criticality: null | {
    impact: number;
    urgency: number;
    nature: string;
    status: string;
    origin: string;
    impact_rationale: string;
    urgency_rationale: string;
    score: number;
    zone: Zone;
    action: string;
    adjusted_score: number | null;
    adjusted_zone: Zone | null;
    weak_source: boolean;
    action_deadline: string | null;
  };
}

export interface Overview {
  page: number;
  pages: number;
  total: number;
  thresholds: { red: number; orange: number; yellow: number };
  cells: Record<string, number>;
  timeline: ({ date: string } & Record<Zone, number>)[];
  sources: string[];
  source_reliability: { source: string; documents: number; craap: number }[];
  executive: { last7: number; previous7: number; topics: { topic: string; documents: number }[] };
  single_source_bias: string | null;
  deadlines: { id: string; title: string | null; zone: Zone; at: string }[];
  documents: CriticalityDoc[];
  summary: Record<Zone, number> & { pending: number; total: number };
  risks: Record<
    string,
    {
      zone: Zone | null;
      documents: {
        id: string;
        title: string | null;
        url: string | null;
        zone: Zone;
      }[];
    }
  >;
}

export type Query = Record<string, string | number | undefined>;

export const useCriticality = (projectId?: string, params: Query = {}) =>
  useQuery({
    queryKey: ["criticality", projectId, "overview", params],
    enabled: Boolean(projectId),
    placeholderData: (previous: Overview | undefined) => previous,
    // Rafraîchissement périodique : les nouvelles urgences apparaissent sans recharger.
    refetchInterval: 30_000,
    queryFn: async () =>
      (await api.get<Overview>(`/projects/${projectId}/criticality`, { params })).data,
  });

export const useCriticalityBadges = (projectId?: string) =>
  useQuery({
    queryKey: ["criticality", projectId, "badges"],
    enabled: Boolean(projectId),
    queryFn: async () =>
      (await api.get<Record<string, { score: number; zone: Zone; action: string }>>(
        `/projects/${projectId}/criticality/badges`,
      )).data,
  });
