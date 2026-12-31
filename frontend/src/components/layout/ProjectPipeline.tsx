import { useCallback } from "react";
import { useCriticality } from "../criticality/criticality.data";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { decisionService } from "../../services/api";

interface Page {
  to: string;
  label: string;
  help: string;
}
interface Phase {
  key: string;
  label: string;
  goal: string;
  stages: string[];
  pages: Page[];
}
interface PipelineStatus {
  stages: Array<{ key: string; total: number; pending: number }>;
  next_steps: Array<{ stage: string; message: string }>;
}

const phases = (id: string): Phase[] => {
  const p = `/projects/${id}`;
  return [
    {
      key: "cadrage",
      label: "Cadrage",
      goal: "Dire ce que vous cherchez",
      stages: [],
      pages: [
        {
          to: p,
          label: "Projet et hypothèses",
          help: "Définissez les objectifs, les axes, les hypothèses à vérifier et les plans de collecte.",
        },
        {
          to: `/graph?projectId=${id}`,
          label: "Arborescence",
          help: "Voyez comment objectifs, axes et hypothèses sont reliés.",
        },
      ],
    },
    {
      key: "collecte",
      label: "Collecte",
      goal: "Rassembler les documents",
      stages: ["collecte"],
      pages: [
        {
          to: `${p}/cockpit`,
          label: "Tableau de bord",
          help: "Voyez ce qui est arrivé et ce qui attend un traitement.",
        },
        {
          to: `${p}/raw-items`,
          label: "Documents collectés",
          help: "Tout ce qui est arrivé, tel quel, avant tout traitement.",
        },
        {
          to: `${p}/sources`,
          label: "Fiabilité des sources",
          help: "Notez qui publie : la fiabilité de la source est distincte de la qualité du document.",
        },
      ],
    },
    {
      key: "traitement",
      label: "Traitement",
      goal: "Nettoyer puis qualifier",
      stages: ["qualification"],
      pages: [
        {
          to: `${p}/processed`,
          label: "Nettoyage",
          help: "Le texte est débarrassé des doublons et du contenu parasite.",
        },
        {
          to: `${p}/noise`,
          label: "Bruit écarté",
          help: "Vérifiez qu’aucun document utile n’a été écarté par erreur.",
        },
        {
          to: `${p}/qualifications`,
          label: "Qualification",
          help: "Chaque document est retenu, mis en revue ou exclu, avec sa raison.",
        },
        {
          to: `${p}/review`,
          label: "À examiner",
          help: "Décidez des documents douteux : tant qu’ils attendent, l’IA ne les analyse pas.",
        },
        {
          to: `${p}/criticality`,
          label: "Matrice de criticité",
          help: "Classez les informations par impact et urgence.",
        },
        {
          to: `${p}/craap`,
          label: "CRAAP",
          help: "Évaluez actualité, pertinence, autorité, exactitude et intention de chaque document.",
        },
        {
          to: `${p}/qualification-config`,
          label: "Règles",
          help: "Réglez les critères de qualification automatique.",
        },
      ],
    },
    {
      key: "analyse",
      label: "Analyse",
      goal: "Comprendre ce qui émerge",
      stages: ["signaux"],
      pages: [
        {
          to: `${p}/guided`,
          label: "Analyse guidée",
          help: "Pour chaque hypothèse : les calculs, l’avis de l’IA expliqué, puis votre décision.",
        },
        {
          to: `${p}/enriched`,
          label: "Enrichissement IA",
          help: "L’IA extrait les faits et les citations des documents approuvés.",
        },
        {
          to: `${p}/synthesis`,
          label: "Hypothèses et signaux",
          help: "Réponses sourcées aux questions de veille, contradictions et signaux faibles.",
        },
        {
          to: `${p}/insights`,
          label: "Tableau de bord",
          help: "Tendances, opportunités, menaces et anomalies.",
        },
        {
          to: `/analyse/${id}`,
          label: "Analyse stratégique",
          help: "Lecture stratégique des résultats du projet.",
        },
        {
          to: `${p}/tags`,
          label: "Étiquettes",
          help: "Définissez les étiquettes appliquées aux preuves.",
        },
      ],
    },
    {
      key: "decision",
      label: "Décision",
      goal: "Agir et le justifier",
      stages: ["risques", "recommandations", "actions"],
      pages: [
        {
          to: `${p}/risks`,
          label: "Risques",
          help: "Cotez probabilité et impact de 1 à 5.",
        },
        {
          to: `${p}/decisions`,
          label: "Recommandations et actions",
          help: "Validez les recommandations puis planifiez qui fait quoi, et pour quand.",
        },
        {
          to: `${p}/validation`,
          label: "Validation",
          help: "Suivez les décisions humaines prises sur le projet.",
        },
        {
          to: `${p}/report`,
          label: "Rapport",
          help: "Le document à présenter au décideur.",
        },
      ],
    },
  ];
};

const NEXT_PAGE: Record<string, string> = {
  collecte: "raw-items",
  qualification: "review",
  enrichissement: "enriched",
  signaux: "synthesis",
  risques: "risks",
  recommandations: "decisions",
  actions: "decisions",
};

/** Repère de parcours commun à toutes les pages d'un projet. */
export default function ProjectPipeline({ projectId }: { projectId: string }) {
  const { pathname } = useLocation();
  const { data } = useQuery<PipelineStatus>({
    queryKey: ["pipeline-status", projectId],
    queryFn: () =>
      decisionService
        .getPipelineStatus(projectId)
        .then((r) => r.data as PipelineStatus),
  });
  const list = phases(projectId);
  const matches = (to: string) => {
    const path = to.split("?")[0];
    return path === `/projects/${projectId}`
      ? pathname === path
      : pathname === path || pathname.startsWith(`${path}/`);
  };
  const phase =
    list.find((item) => item.pages.some((page) => matches(page.to))) ??
    list.find(
      (item) =>
        item.key === (pathname.includes("/plans/") ? "collecte" : "cadrage"),
    )!;
  const page = phase.pages.find((item) => matches(item.to));
  const next = data?.next_steps?.[0];

  // Ref stable : scrollIntoView ne doit s'exécuter qu'au changement d'étape
  // (et seulement sur mobile, où la barre d'étapes défile horizontalement).
  // Un ref inline relancerait le scroll à chaque re-render (refetch React Query)
  // et ramènerait la page en haut pendant la lecture du contenu.
  const activeStepRef = useCallback((node: HTMLLIElement | null) => {
    if (node && window.innerWidth < 1024) {
      node.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, []);

  const zones = useCriticality(projectId, { limit: 1 }).data?.summary;
  const summary = (item: Phase) => {
    const stages = (data?.stages ?? []).filter((s) =>
      item.stages.includes(s.key),
    );
    if (!stages.length) return { text: item.goal, waiting: false };
    const pending = stages.reduce((sum, s) => sum + s.pending, 0);
    if (pending) return { text: `${pending} en attente`, waiting: true };
    const total = stages.reduce((sum, s) => sum + s.total, 0);
    return {
      text: total ? `${total} élément${total > 1 ? "s" : ""}` : "Pas commencé",
      waiting: false,
    };
  };

  return (
    <div
      className="no-print px-4 sm:px-6 lg:px-8 pt-4"
      style={{ color: "var(--va-text)" }}
    >
      <nav aria-label="Étapes du projet" className="overflow-x-auto">
        <ol className="flex gap-2 min-w-max lg:min-w-0 lg:grid lg:grid-cols-5">
          {list.map((item, index) => {
            const active = item.key === phase.key;
            const state = summary(item);
            return (
              <li
                key={item.key}
                // Sur mobile, garder l'étape courante visible.
                ref={active ? activeStepRef : undefined}
              >
                <Link
                  to={item.pages[0].to}
                  aria-current={active ? "step" : undefined}
                  className="block rounded-xl px-4 py-2.5 min-w-40"
                  style={{
                    background: active ? "#6D3FD9" : "var(--va-surface)",
                    color: active ? "#FFFFFF" : "var(--va-text)",
                    border: `1px solid ${active ? "#6D3FD9" : "var(--va-border)"}`,
                  }}
                >
                  <span className="block text-sm font-bold">
                    {index + 1}. {item.label}
                  </span>
                  <span
                    className="block text-xs"
                    style={{
                      color: active
                        ? "#FFFFFF"
                        : state.waiting
                          ? "var(--va-warning)"
                          : "var(--va-text-muted)",
                    }}
                  >
                    {state.text}
                  </span>
                  {item.key === "traitement" && zones && zones.RED + zones.ORANGE > 0 && (
                    <span
                      className="block text-xs font-bold"
                      title={`Critique ${zones.RED}, élevé ${zones.ORANGE}, à valider ${zones.pending}`}
                    >
                      {zones.RED} urgence(s), {zones.ORANGE} alerte(s)
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>

      <div
        className="mt-2 rounded-xl p-2"
        style={{
          background: "var(--va-surface)",
          border: "1px solid var(--va-border)",
        }}
      >
        <nav
          aria-label={`Pages de l’étape ${phase.label}`}
          className="flex gap-1 overflow-x-auto"
        >
          {phase.pages.map((item) => {
            const active = item === page;
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? "page" : undefined}
                className="px-3 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap"
                style={
                  active
                    ? {
                        background: "var(--va-accent-soft)",
                        color: "var(--va-accent)",
                      }
                    : { color: "var(--va-text-secondary)" }
                }
              >
                {item.label}
              </Link>
            );
          })}
          <Link
            to={`/projects/${projectId}/workflow`}
            className="ml-auto px-3 py-1.5 text-sm whitespace-nowrap"
            style={{ color: "var(--va-text-muted)" }}
          >
            Comprendre le cycle
          </Link>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2 pb-1">
          <p className="text-sm">{page?.help ?? phase.goal}</p>
          {next && (
            <Link
              to={`/projects/${projectId}/${NEXT_PAGE[next.stage]}`}
              className="text-sm font-semibold px-4 py-2 rounded-lg"
              style={{ background: "#6D3FD9", color: "#FFFFFF" }}
            >
              À faire : {next.message}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
