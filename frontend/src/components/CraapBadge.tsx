const LABELS: Record<string, string> = {
  currency: "Actualité",
  relevance: "Pertinence",
  authority: "Autorité",
  accuracy: "Exactitude",
  purpose: "Intention",
};

export type CraapDimensionKey =
  "currency" | "relevance" | "authority" | "accuracy" | "purpose";

export interface CraapDimensionEntry {
  key: CraapDimensionKey;
  status: string;
  score: number | null;
  rationale: string | null;
}

export interface CraapDocumentEntry {
  processedItemId: string;
  score: number | null;
  dimensions: CraapDimensionEntry[];
}

/** Note CRAAP d'un document, dépliable pour voir les cinq critères et leurs motifs. */
export default function CraapBadge({
  entry,
  max,
  min,
}: {
  entry?: CraapDocumentEntry;
  max: number;
  min: number;
}) {
  if (!entry)
    return (
      <span className="text-xs" style={{ color: "var(--va-text-muted)" }}>
        CRAAP : non évalué
      </span>
    );
  const score: number | null = entry.score;
  const color =
    score === null
      ? "var(--va-text-muted)"
      : score < min
        ? "var(--va-danger)"
        : score >= 1.5
          ? "var(--va-success)"
          : "var(--va-warning)";
  return (
    <details className="text-xs" onClick={(event) => event.stopPropagation()}>
      <summary className="cursor-pointer font-semibold" style={{ color }}>
        CRAAP : {score === null ? "incomplet" : `${score.toFixed(1)} / ${max}`}{" "}
        · pourquoi ?
      </summary>
      <ul
        className="mt-1 space-y-1 max-w-sm whitespace-normal"
        style={{ color: "var(--va-text)" }}
      >
        {entry.dimensions.map((d) => (
          <li key={d.key}>
            <strong>
              {LABELS[d.key]} :{" "}
              {d.status === "KNOWN" ? `${d.score} / ${max}` : "inconnu"}
            </strong>
            {d.rationale && <span> — {d.rationale}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}
