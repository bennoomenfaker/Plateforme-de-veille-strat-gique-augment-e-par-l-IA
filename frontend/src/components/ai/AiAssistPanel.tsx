import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { formatApiError } from "../../services/api";

type Row = {
  id: string;
  title?: string;
  entity_name?: string;
  review_status?: string;
  validation_status?: string;
  status?: string;
};

async function fetchRows(url: string): Promise<Row[]> {
  const { data } = await api.get(url);
  const rows = Array.isArray(data) ? data : (data?.data ?? data?.items ?? []);
  return Array.isArray(rows) ? (rows as Row[]) : [];
}

/** Boutons de génération : seuls les éléments déjà validés sont proposés. */
export default function AiAssistPanel({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const [message, setMessage] = useState("");

  const signals = useQuery({
    queryKey: ["ai-assist", "signals", projectId],
    queryFn: () => fetchRows(`/insight-engine/weak-signals/${projectId}`),
  });
  const risks = useQuery({
    queryKey: ["ai-assist", "risks", projectId],
    queryFn: () => fetchRows(`/projects/${projectId}/risks`),
  });
  const recommendations = useQuery({
    queryKey: ["ai-assist", "recommendations", projectId],
    queryFn: () => fetchRows(`/projects/${projectId}/recommendations`),
  });

  const generate = useMutation({
    mutationFn: (url: string) => api.post(url, undefined, { timeout: 320000 }),
    onSuccess: () => {
      setMessage("Proposition créée : relisez-la puis validez-la.");
      void client.invalidateQueries();
    },
    onError: (error) =>
      setMessage(formatApiError(error, "Génération impossible.")),
  });

  const groups = [
    {
      label: "Créer un risque",
      path: "risk-from-signal",
      rows: signals.data?.filter((row) => row.review_status === "VALIDATED"),
    },
    {
      label: "Proposer des recommandations",
      path: "recommendations-from-risk",
      rows: risks.data?.filter((row) => row.validation_status === "VALIDATED"),
    },
    {
      label: "Créer un plan d’action",
      path: "action-plan-from-recommendation",
      rows: recommendations.data?.filter((row) => row.status === "VALIDATED"),
    },
  ];

  const isLoading =
    signals.isLoading || risks.isLoading || recommendations.isLoading;
  const hasError = signals.isError || risks.isError || recommendations.isError;
  const buttonStyle: React.CSSProperties = {
    background: "var(--gradient-soft)",
    border: "1px solid #A577FF",
    borderRadius: "0.625rem",
    color: "#FFFFFF",
  };

  return (
    <section
      className="rounded-2xl p-5 mb-6"
      style={{ background: "var(--va-surface)", border: "1px solid var(--va-border)" }}
      aria-labelledby="ai-assist-title"
    >
      <h2
        id="ai-assist-title"
        className="text-sm font-bold"
        style={{ color: "var(--va-text-secondary)" }}
      >
        Assistant IA
      </h2>
      <p className="text-xs mt-1 mb-4" style={{ color: "var(--va-text-muted)" }}>
        Les générations restent des propositions à relire. Seuls les éléments
        déjà validés alimentent l’étape suivante.
      </p>

      {isLoading && (
        <p className="text-xs" style={{ color: "var(--va-text-muted)" }}>
          Chargement des éléments validés…
        </p>
      )}
      {hasError && (
        <p className="text-xs mb-3" role="alert" style={{ color: "var(--va-text-secondary)" }}>
          Certains éléments n’ont pas pu être chargés. Vous pouvez réessayer en
          actualisant la page.
        </p>
      )}

      <div className="space-y-2">
        {groups.flatMap((group) =>
          (group.rows ?? []).map((row) => (
            <div
              key={`${group.path}-${row.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2"
              style={{ background: "var(--va-surface-sunken)", border: "1px solid var(--va-border)" }}
            >
              <span
                className="text-xs font-medium"
                style={{ color: "var(--va-text)" }}
              >
                {row.title ?? row.entity_name ?? "Élément validé"}
              </span>
              <button
                type="button"
                disabled={generate.isPending}
                onClick={() =>
                  generate.mutate(
                    `/projects/${projectId}/ai/${group.path}/${row.id}`,
                  )
                }
                className="px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                style={buttonStyle}
              >
                {group.label}
              </button>
            </div>
          )),
        )}
      </div>

      {!isLoading &&
        !hasError &&
        groups.every((group) => !group.rows?.length) && (
          <p className="text-xs py-2" style={{ color: "var(--va-text-muted)" }}>
            Validez un signal, un risque ou une recommandation pour générer la
            suite.
          </p>
        )}

      <button
        type="button"
        disabled={generate.isPending}
        onClick={() =>
          generate.mutate(`/reports/project/${projectId}/ai-snapshot`)
        }
        className="mt-4 px-4 py-2 text-xs font-bold disabled:opacity-50"
        style={buttonStyle}
      >
        Générer le rapport IA
      </button>
      {generate.isPending && (
        <p className="text-xs mt-2" style={{ color: "var(--va-text-muted)" }}>
          Génération en cours…
        </p>
      )}
      {message && (
        <p
          role="status"
          aria-live="polite"
          className="text-xs mt-2"
          style={{ color: "var(--va-text-secondary)" }}
        >
          {message}
        </p>
      )}
    </section>
  );
}
