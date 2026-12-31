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
  };
}

export interface Overview {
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

export const useCriticality = (projectId?: string) =>
  useQuery({
    queryKey: ["criticality", projectId],
    enabled: Boolean(projectId),
    queryFn: async () =>
      (await api.get<Overview>(`/projects/${projectId}/criticality`)).data,
  });
