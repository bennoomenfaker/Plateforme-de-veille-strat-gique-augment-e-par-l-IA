import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { useOrgRole } from "../hooks/useOrgRole";
import { formatApiError, projectsService, taggingService } from "../services/api";
import { getEvidenceTagPermissions } from "./evidenceTagPermissions";

const DIMENSIONS = [
  "NATURE",
  "SIGNAL_STRENGTH",
  "ORIENTATION",
  "EFFECT_TYPE",
  "THEME",
  "ATTACHMENT",
  "TEMPORALITY",
  "REVIEW_STATUS",
] as const;

interface Props {
  projectId: string;
  evidenceId: string;
}

/**
 * Étiquetage manuel d'une preuve (4a-1).
 *
 * P1-01 : l'ajout manuel utilise la route analyste (`addAnalystTags`) et
 * n'envoie ni `source` ni `validated`. La validation est réservée aux rôles
 * PROPRIETAIRE / MANAGER (option A). LECTEUR n'écrit pas : les contrôles de
 * modification sont absents de l'interface (R3) — le backend reste l'autorité
 * (403).
 */
export default function EvidenceTagPanel({ projectId, evidenceId }: Props) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { role } = useOrgRole();
  const [dimension, setDimension] = useState<string>("NATURE");
  const [tagValue, setTagValue] = useState("");
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null);

  // Miroir de la garde backend (propriétaire du projet OU rôle org
  // PROPRIETAIRE/MANAGER). UX uniquement : le backend revérifie chaque appel.
  const projectQuery = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => projectsService.getById(projectId).then((r) => r.data),
    enabled: !!projectId,
    staleTime: 5 * 60 * 1000,
  });
  const isProjectOwner =
    !!user?.id &&
    !!projectQuery.data?.owner_user_id &&
    projectQuery.data.owner_user_id === user.id;
  const { canModify, canValidate } = getEvidenceTagPermissions(
    role,
    isProjectOwner,
  );

  const definitionsQuery = useQuery({
    queryKey: ["tag-definitions", projectId],
    queryFn: () => taggingService.listDefinitions(projectId).then((r) => r.data),
    enabled: !!projectId,
  });

  const tagsQuery = useQuery({
    queryKey: ["evidence-tags", projectId, evidenceId],
    queryFn: () => taggingService.listTags(projectId, evidenceId).then((r) => r.data),
    enabled: !!projectId && !!evidenceId,
  });

  const definitions: any[] = Array.isArray(definitionsQuery.data)
    ? definitionsQuery.data
    : [];
  const tags: any[] = Array.isArray(tagsQuery.data) ? tagsQuery.data : [];

  const definitionsForDimension = useMemo(
    () =>
      definitions.filter(
        (d) => d.dimension === dimension && d.is_active !== false,
      ),
    [definitions, dimension],
  );

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["evidence-tags", projectId, evidenceId] });
  };

  const seedMutation = useMutation({
    mutationFn: () => taggingService.seedDefinitions(projectId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tag-definitions", projectId] });
      setMessage({ type: "success", text: "Définitions de base créées." });
    },
    onError: (error) =>
      setMessage({
        type: "error",
        text: formatApiError(error, "Impossible de créer les définitions."),
      }),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      taggingService.addAnalystTags(projectId, evidenceId, {
        tags: [
          {
            dimension,
            tagValue: tagValue.trim(),
          },
        ],
        requireDefinition: true,
        strict: false,
      }),
    onSuccess: (response) => {
      const data = response.data;
      if (Array.isArray(data?.rejected) && data.rejected.length > 0) {
        const details = data.rejected[0]?.issues
          ?.map((issue: any) => issue.message ?? issue.code)
          .join(", ");
        setMessage({
          type: "error",
          text: `Étiquette refusée par les règles métier${details ? ` : ${details}` : "."}`,
        });
        return;
      }
      setTagValue("");
      invalidate();
      setMessage({ type: "success", text: "Étiquette associée." });
    },
    onError: (error) =>
      setMessage({
        type: "error",
        text: formatApiError(error, "Impossible d'associer cette étiquette."),
      }),
  });

  const validationMutation = useMutation({
    mutationFn: (input: { tagId: string; validated: boolean }) =>
      taggingService.validateTag(projectId, input.tagId, input.validated),
    onSuccess: (_data, variables) => {
      invalidate();
      setMessage({
        type: "success",
        text: variables.validated
          ? "Étiquette validée par l'analyste."
          : "Validation retirée.",
      });
    },
    onError: (error, variables) =>
      setMessage({
        type: "error",
        text: formatApiError(
          error,
          variables.validated
            ? "Impossible de valider cette étiquette."
            : "Impossible de retirer la validation.",
        ),
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: (tagId: string) => taggingService.deleteTag(projectId, tagId),
    onSuccess: () => {
      invalidate();
      setMessage({ type: "success", text: "Étiquette retirée." });
    },
    onError: (error) =>
      setMessage({
        type: "error",
        text: formatApiError(error, "Impossible de retirer cette étiquette."),
      }),
  });

  return (
    <div
      className="mt-3 pt-3"
      style={{ borderTop: "1px solid var(--va-border)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <p
          className="text-[10px] font-bold uppercase tracking-widest"
          style={{ color: "var(--va-text-muted)" }}
        >
          Étiquettes de la preuve
        </p>
        <details className="text-[10px]" style={{ color: "var(--va-text-secondary)" }}>
          <summary className="cursor-pointer" style={{ color: "var(--va-text-secondary)" }}>
            Consulter les définitions ({definitions.length})
          </summary>
          <div
            className="mt-2 p-2 rounded-lg max-h-40 overflow-auto space-y-1"
            style={{ background: "var(--va-surface-sunken)", border: "1px solid var(--va-border)" }}
          >
            {definitions.length === 0 ? (
              <div>
                <p className="mb-2" style={{ color: "var(--va-text-muted)" }}>
                  Aucune définition pour ce projet.
                </p>
                {canModify && (
                  <button
                    type="button"
                    onClick={() => seedMutation.mutate()}
                    disabled={seedMutation.isPending}
                    className="text-[10px] font-semibold px-2 py-1 rounded-lg"
                    style={{
                      background: "rgba(165,119,255,0.12)",
                      color: "var(--va-text-secondary)",
                      border: "1px solid rgba(165,119,255,0.25)",
                    }}
                  >
                    {seedMutation.isPending
                      ? "Création…"
                      : "Créer les définitions de base"}
                  </button>
                )}
              </div>
            ) : (
              DIMENSIONS.map((dim) => {
                const rows = definitions.filter(
                  (d) => d.dimension === dim && d.is_active !== false,
                );
                if (rows.length === 0) return null;
                return (
                  <div key={dim}>
                    <span className="font-semibold" style={{ color: "var(--va-text)" }}>
                      {dim}
                    </span>{" "}
                    : {rows.map((d) => d.value).join(" · ")}
                  </div>
                );
              })
            )}
          </div>
        </details>
      </div>

      {tagsQuery.isLoading ? (
        <p className="text-[10px]" style={{ color: "var(--va-text-muted)" }}>
          Chargement des étiquettes…
        </p>
      ) : tags.length === 0 ? (
        <p className="text-[10px] mb-2" style={{ color: "var(--va-text-muted)" }}>
          Aucune étiquette associée.
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {tags.map((tag) => (
            <span
              key={tag.id}
              className="inline-flex items-center gap-1.5 text-[10px] px-2 py-1 rounded-full"
              style={{
                background: tag.validated
                  ? "rgba(16,185,129,0.12)"
                  : "rgba(107,114,128,0.12)",
                color: tag.validated ? "var(--va-success)" : "var(--va-text)",
                border: `1px solid ${tag.validated ? "rgba(16,185,129,0.3)" : "#B9AEE3"}`,
              }}
              title={`Source ${tag.source ?? "—"} · ${tag.validated ? "validée" : "non validée"}`}
            >
              <span style={{ color: "var(--va-text-secondary)" }}>{tag.dimension} :</span>
              <strong>{tag.tag_value}</strong>
              {tag.source === "ANALYST" && (
                <span style={{ color: "var(--va-text-secondary)" }}>(analyste)</span>
              )}
              {tag.validated ? (
                <span title="Validée">✓ validée</span>
              ) : canValidate ? (
                <button
                  type="button"
                  onClick={() =>
                    validationMutation.mutate({ tagId: tag.id, validated: true })
                  }
                  disabled={validationMutation.isPending}
                  className="underline"
                  style={{ color: "var(--va-text-secondary)" }}
                >
                  Valider
                </button>
              ) : null}
              {tag.validated && canValidate && (
                <button
                  type="button"
                  onClick={() =>
                    validationMutation.mutate({ tagId: tag.id, validated: false })
                  }
                  disabled={validationMutation.isPending}
                  className="underline"
                  title="Retirer la validation"
                  style={{ color: "var(--va-text-secondary)" }}
                >
                  Dévalider
                </button>
              )}
              {canModify && (
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(tag.id)}
                  disabled={deleteMutation.isPending}
                  title="Retirer l'étiquette"
                  style={{ color: "var(--va-danger)" }}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {canModify && (
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[10px]" style={{ color: "var(--va-text-muted)" }}>
          <span className="block mb-1">Dimension</span>
          <select
            value={dimension}
            onChange={(event) => {
              setDimension(event.target.value);
              setTagValue("");
            }}
            className="text-[11px] px-2 py-1.5 rounded-lg outline-none"
            style={{
              background: "var(--va-surface-sunken)",
              color: "var(--va-text)",
              border: "1px solid var(--va-border)",
            }}
          >
            {DIMENSIONS.map((dim) => (
              <option key={dim} value={dim}>
                {dim}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[10px]" style={{ color: "var(--va-text-muted)" }}>
          <span className="block mb-1">Valeur (définition du projet)</span>
          <select
            value={tagValue}
            onChange={(event) => setTagValue(event.target.value)}
            className="text-[11px] px-2 py-1.5 rounded-lg outline-none"
            style={{
              background: "var(--va-surface-sunken)",
              color: "var(--va-text)",
              border: "1px solid var(--va-border)",
              minWidth: 160,
            }}
          >
            <option value="">— choisir —</option>
            {definitionsForDimension.map((d) => (
              <option key={d.id} value={d.value}>
                {d.value}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            if (!tagValue.trim()) {
              setMessage({
                type: "error",
                text: "Choisissez une valeur définie pour ce projet.",
              });
              return;
            }
            addMutation.mutate();
          }}
          disabled={addMutation.isPending || definitions.length === 0}
          className="text-[10px] font-semibold px-2.5 py-1.5 rounded-lg"
          style={{
            background:
              addMutation.isPending || definitions.length === 0
                ? "#D6CBFA"
                : "rgba(165,119,255,0.15)",
            color:
              addMutation.isPending || definitions.length === 0
                ? "#B9AEE3"
                : "#C8AAFF",
            border: "1px solid rgba(165,119,255,0.25)",
          }}
        >
          {addMutation.isPending ? "Ajout…" : "+ Associer"}
        </button>
        {definitions.length === 0 && (
          <button
            type="button"
            onClick={() => seedMutation.mutate()}
            disabled={seedMutation.isPending}
            className="text-[10px] font-semibold px-2.5 py-1.5 rounded-lg"
            style={{
              background: "rgba(251,191,36,0.1)",
              color: "var(--va-warning)",
              border: "1px solid rgba(251,191,36,0.25)",
            }}
          >
            Créer les définitions de base
          </button>
        )}
      </div>
      )}

      {message && (
        <p
          className="text-[10px] mt-2"
          style={{ color: message.type === "error" ? "var(--va-danger)" : "var(--va-success)" }}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
