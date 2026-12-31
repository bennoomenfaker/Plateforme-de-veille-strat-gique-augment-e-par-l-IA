import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Layout from "../../components/layout/Layout";
import { formatApiError, taggingService } from "../../services/api";

type Dimension =
  | "NATURE"
  | "SIGNAL_STRENGTH"
  | "ORIENTATION"
  | "EFFECT_TYPE"
  | "THEME"
  | "ATTACHMENT"
  | "TEMPORALITY"
  | "REVIEW_STATUS";

interface TagDefinition {
  id: string;
  dimension: Dimension;
  value: string;
  normalized_value: string;
  aliases: string[];
  description: string | null;
  category: string | null;
  is_active: boolean;
  is_system: boolean;
  sort_order: number;
}

const DIMENSIONS: Array<{ value: Dimension; label: string }> = [
  { value: "NATURE", label: "Nature" },
  { value: "SIGNAL_STRENGTH", label: "Force du signal" },
  { value: "ORIENTATION", label: "Orientation" },
  { value: "EFFECT_TYPE", label: "Type d'effet" },
  { value: "THEME", label: "Thème" },
  { value: "ATTACHMENT", label: "Rattachement" },
  { value: "TEMPORALITY", label: "Temporalité" },
  { value: "REVIEW_STATUS", label: "Statut de revue" },
];

const DIMENSION_LABEL: Record<string, string> = Object.fromEntries(
  DIMENSIONS.map((dimension) => [dimension.value, dimension.label]),
);

const cardStyle: React.CSSProperties = {
  background: "var(--va-surface)",
  border: "1px solid var(--va-border)",
  borderRadius: "1rem",
  padding: "1.25rem",
};

export default function ProjectTagDefinitionsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [dimensionFilter, setDimensionFilter] = useState<"" | Dimension>("");
  const [newDimension, setNewDimension] = useState<Dimension>("THEME");
  const [newValue, setNewValue] = useState("");
  const [newAliases, setNewAliases] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [notification, setNotification] = useState<{ type: "success" | "error"; msg: string } | null>(
    null,
  );

  const notify = (type: "success" | "error", msg: string) => {
    setNotification({ type, msg });
    window.setTimeout(() => setNotification(null), 6000);
  };

  const { data, isLoading, isError, error, refetch } = useQuery<TagDefinition[]>({
    queryKey: ["tag-definitions", projectId, dimensionFilter],
    queryFn: () =>
      taggingService
        .listDefinitions(projectId!, dimensionFilter || undefined)
        .then((r) => r.data),
    enabled: !!projectId,
  });

  const definitions = data ?? [];

  const grouped = useMemo(() => {
    const map = new Map<string, TagDefinition[]>();
    for (const definition of definitions) {
      const list = map.get(definition.dimension) ?? [];
      list.push(definition);
      map.set(definition.dimension, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) =>
      (DIMENSION_LABEL[a] ?? a).localeCompare(DIMENSION_LABEL[b] ?? b),
    );
  }, [definitions]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["tag-definitions", projectId] });

  const seedMutation = useMutation({
    mutationFn: () => taggingService.seedDefinitions(projectId!),
    onSuccess: (res) => {
      invalidate();
      notify(
        "success",
        `${res.data.seeded} définition(s) de base ajoutée(s) (${res.data.total} au total dans la convention).`,
      );
    },
    onError: (err) =>
      notify("error", formatApiError(err, "Impossible d'amorcer les définitions.")),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      taggingService.upsertDefinition(projectId!, {
        dimension: newDimension,
        value: newValue.trim(),
        aliases: newAliases
          .split(",")
          .map((alias) => alias.trim())
          .filter(Boolean),
        category: newCategory.trim() || undefined,
      }),
    onSuccess: () => {
      invalidate();
      setNewValue("");
      setNewAliases("");
      setNewCategory("");
      notify("success", "Définition enregistrée.");
    },
    onError: (err) =>
      notify("error", formatApiError(err, "Impossible d'enregistrer la définition.")),
  });

  const deleteMutation = useMutation({
    mutationFn: (definitionId: string) =>
      taggingService.deleteDefinition(projectId!, definitionId),
    onSuccess: () => {
      invalidate();
      notify("success", "Définition supprimée.");
    },
    onError: (err) =>
      notify("error", formatApiError(err, "Impossible de supprimer la définition.")),
  });

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-5xl mx-auto">
        {notification && (
          <div
            className="mb-4 px-4 py-3 rounded-xl text-sm font-medium"
            style={
              notification.type === "success"
                ? {
                    background: "rgba(16,185,129,0.1)",
                    color: "var(--va-success)",
                    border: "1px solid rgba(16,185,129,0.2)",
                  }
                : {
                    background: "rgba(239,68,68,0.1)",
                    color: "var(--va-danger)",
                    border: "1px solid rgba(239,68,68,0.2)",
                  }
            }
          >
            {notification.msg}
          </div>
        )}

        <div className="flex items-center gap-2 mb-6 text-xs" style={{ color: "var(--va-text-muted)" }}>
          <Link to="/projects" className="hover:text-white transition">
            Projets
          </Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">
            Projet
          </Link>
          <span>/</span>
          <span style={{ color: "var(--va-text)" }}>Définitions d'étiquettes</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-white">Définitions d'étiquettes</h1>
            <p className="text-sm mt-1 max-w-2xl" style={{ color: "var(--va-text-muted)" }}>
              Valeurs autorisées par dimension pour ce projet. Le backend valide
              chaque proposition et résout les alias ; une valeur système de la
              convention ne peut pas être supprimée.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/projects/${projectId}/qualifications`}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{
                background: "var(--va-surface)",
                color: "var(--va-text-secondary)",
                border: "1px solid var(--va-border)",
              }}
            >
              Retour aux décisions
            </Link>
            <button
              onClick={() => seedMutation.mutate()}
              disabled={seedMutation.isPending}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{
                background: seedMutation.isPending
                  ? "#D6CBFA"
                  : "var(--gradient-soft)",
                color: seedMutation.isPending ? "var(--va-text-muted)" : "white",
              }}
            >
              {seedMutation.isPending ? "Amorçage…" : "Amorcer la convention"}
            </button>
          </div>
        </div>

        {/* Ajout */}
        <div style={{ ...cardStyle, marginBottom: "1.5rem" }}>
          <p className="text-xs font-semibold mb-3" style={{ color: "var(--va-text)" }}>
            Ajouter ou compléter une définition
          </p>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (newValue.trim()) createMutation.mutate();
            }}
          >
            <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
              <span className="block mb-1">Dimension</span>
              <select
                value={newDimension}
                onChange={(event) => setNewDimension(event.target.value as Dimension)}
                className="text-xs px-3 py-2 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                }}
              >
                {DIMENSIONS.map((dimension) => (
                  <option key={dimension.value} value={dimension.value}>
                    {dimension.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
              <span className="block mb-1">Valeur</span>
              <input
                value={newValue}
                onChange={(event) => setNewValue(event.target.value)}
                placeholder="ex. RÉGLEMENTATION"
                className="text-xs px-3 py-2 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                  minWidth: "180px",
                }}
              />
            </label>
            <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
              <span className="block mb-1">Alias (séparés par des virgules)</span>
              <input
                value={newAliases}
                onChange={(event) => setNewAliases(event.target.value)}
                placeholder="ex. réglementaire, loi"
                className="text-xs px-3 py-2 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                  minWidth: "200px",
                }}
              />
            </label>
            <label className="text-xs" style={{ color: "var(--va-text-muted)" }}>
              <span className="block mb-1">Catégorie (optionnel)</span>
              <input
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value)}
                placeholder="ex. Marché"
                className="text-xs px-3 py-2 rounded-xl outline-none"
                style={{
                  background: "var(--va-surface-sunken)",
                  color: "var(--va-text)",
                  border: "1px solid var(--va-border)",
                  minWidth: "140px",
                }}
              />
            </label>
            <button
              type="submit"
              disabled={!newValue.trim() || createMutation.isPending}
              className="text-xs font-semibold px-4 py-2 rounded-xl"
              style={{
                background: newValue.trim()
                  ? "var(--gradient-soft)"
                  : "#D6CBFA",
                color: newValue.trim() ? "white" : "var(--va-text-muted)",
              }}
            >
              {createMutation.isPending ? "Enregistrement…" : "Enregistrer"}
            </button>
          </form>
        </div>

        {/* Filtre */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <button
            onClick={() => setDimensionFilter("")}
            className="text-xs font-semibold px-3 py-1.5 rounded-xl"
            style={
              dimensionFilter === ""
                ? { background: "var(--gradient-soft)", color: "white" }
                : { background: "var(--va-surface-sunken)", color: "var(--va-text-muted)", border: "1px solid var(--va-border)" }
            }
          >
            Toutes
          </button>
          {DIMENSIONS.map((dimension) => (
            <button
              key={dimension.value}
              onClick={() => setDimensionFilter(dimension.value)}
              className="text-xs font-semibold px-3 py-1.5 rounded-xl"
              style={
                dimensionFilter === dimension.value
                  ? {
                      background: "rgba(165,119,255,0.12)",
                      color: "var(--va-text-secondary)",
                      border: "1px solid rgba(165,119,255,0.25)",
                    }
                  : { background: "var(--va-surface-sunken)", color: "var(--va-text-muted)", border: "1px solid var(--va-border)" }
              }
            >
              {dimension.label}
            </button>
          ))}
        </div>

        {/* Liste */}
        <div
          style={{
            background: "var(--va-surface)",
            border: "1px solid var(--va-border)",
            borderRadius: "1rem",
          }}
          className="overflow-hidden"
        >
          {isLoading ? (
            <div className="py-16 text-center text-sm" style={{ color: "var(--va-text-muted)" }}>
              Chargement des définitions…
            </div>
          ) : isError ? (
            <div className="py-16 text-center">
              <p className="text-sm font-medium mb-2" style={{ color: "var(--va-danger)" }}>
                {formatApiError(error, "Impossible de charger les définitions.")}
              </p>
              <button
                onClick={() => refetch()}
                className="text-xs px-3 py-1.5 rounded-lg"
                style={{ background: "var(--va-surface-sunken)", color: "var(--va-text-secondary)", border: "1px solid var(--va-border)" }}
              >
                Réessayer
              </button>
            </div>
          ) : definitions.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-4xl mb-3">🏷️</p>
              <p className="text-sm font-medium" style={{ color: "var(--va-text-secondary)" }}>
                Aucune définition pour ce projet
              </p>
              <p className="text-xs mt-1 max-w-md mx-auto" style={{ color: "var(--va-text-muted)" }}>
                Amorcez la convention pour créer les valeurs de base, puis ajoutez
                vos valeurs et alias. Tant qu'aucune définition n'existe, la
                proposition d'étiquettes reste possible mais non contrainte.
              </p>
            </div>
          ) : (
            grouped.map(([dimension, items]) => (
              <div key={dimension}>
                <div
                  className="px-5 py-2.5 text-[10px] font-bold uppercase tracking-widest"
                  style={{
                    color: "var(--va-text-muted)",
                    background: "var(--va-surface-sunken)",
                    borderBottom: "1px solid var(--va-border)",
                  }}
                >
                  {DIMENSION_LABEL[dimension] ?? dimension}
                </div>
                {items.map((definition) => (
                  <div
                    key={definition.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                    style={{ borderBottom: "1px solid var(--va-border)" }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">
                        {definition.value}
                        {definition.is_system && (
                          <span
                            className="ml-2 text-[10px] px-1.5 py-0.5 rounded"
                            style={{
                              background: "rgba(148,163,184,0.12)",
                              color: "var(--va-text-secondary)",
                              border: "1px solid rgba(148,163,184,0.25)",
                            }}
                          >
                            convention
                          </span>
                        )}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: "var(--va-text-muted)" }}>
                        {definition.aliases.length > 0
                          ? `Alias : ${definition.aliases.join(", ")}`
                          : "Aucun alias"}
                        {definition.category ? ` · ${definition.category}` : ""}
                        {definition.is_active ? "" : " · inactive"}
                      </p>
                    </div>
                    {!definition.is_system && (
                      <button
                        onClick={() => {
                          if (window.confirm(`Supprimer la définition « ${definition.value} » ?`)) {
                            deleteMutation.mutate(definition.id);
                          }
                        }}
                        disabled={deleteMutation.isPending}
                        className="text-xs px-2 py-1 rounded-lg"
                        style={{ color: "var(--va-danger)" }}
                      >
                        Supprimer
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        <p className="text-[11px] mt-3" style={{ color: "var(--va-text-muted)" }}>
          {definitions.length} définition(s). Les mots-clés REQUIRED/CONTEXT/EXCLUDED
          et les concurrents ne disposent pas encore d'API de configuration : ils ne
          sont donc pas éditables ici.
        </p>
      </div>
    </Layout>
  );
}
