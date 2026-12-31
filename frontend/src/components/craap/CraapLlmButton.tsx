import { useMutation, useQueryClient } from "@tanstack/react-query";
import { craapService } from "../../services/craapService";
import { formatApiError } from "../../services/api";

export default function CraapLlmButton({
  projectId,
  processedItemId,
}: {
  projectId: string;
  processedItemId: string;
}) {
  const client = useQueryClient();
  const propose = useMutation({
    mutationFn: () => craapService.proposeWithLlm(projectId, processedItemId),
    onSuccess: () => client.invalidateQueries(),
  });

  return (
    <div className="mb-4 text-xs" style={{ color: "var(--va-text)" }}>
      <button
        type="button"
        disabled={propose.isPending}
        onClick={() => propose.mutate()}
        className="font-semibold px-3 py-2 rounded-lg"
        style={{
          background: "var(--va-surface-sunken)",
          color: "var(--va-text-secondary)",
          border: "1px solid var(--va-border)",
        }}
      >
        {propose.isPending
          ? "Analyse en cours…"
          : "Proposer avec l’IA (autorité, exactitude, objectif)"}
      </button>
      {propose.isSuccess && (
        <p role="status">
          Proposition créée : ouvrez la plus récente, puis validez-la ou
          corrigez-la.
        </p>
      )}
      {propose.isError && (
        <p role="alert">
          {formatApiError(propose.error, "Proposition impossible.")}
        </p>
      )}
    </div>
  );
}
