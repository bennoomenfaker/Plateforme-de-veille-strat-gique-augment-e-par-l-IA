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
    <div className="mb-4 text-xs" style={{ color: "#150A35" }}>
      <button
        type="button"
        disabled={propose.isPending}
        onClick={() => propose.mutate()}
        className="font-semibold px-3 py-2 rounded-lg"
        style={{
          background: "#F1ECFF",
          color: "#4B2E9E",
          border: "1px solid #D6CBFA",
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
