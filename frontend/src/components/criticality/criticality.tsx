import { Link } from "react-router-dom";
import { useCriticalityBadges, ZONES, type Zone } from "./criticality.data";

export function ZonePill({ zone, text }: { zone: Zone; text?: string }) {
  return (
    <span
      className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full"
      style={{ background: ZONES[zone].bg, color: ZONES[zone].color }}
    >
      {text ?? ZONES[zone].label}
    </span>
  );
}

export function CriticalityBadge({
  projectId,
  itemId,
}: {
  projectId: string;
  itemId: string;
}) {
  const c = useCriticalityBadges(projectId).data?.[itemId];
  return (
    <Link
      to={`/projects/${projectId}/criticality?doc=${itemId}`}
      onClick={(e) => e.stopPropagation()}
      className="inline-block mt-1 mr-2"
    >
      {c ? (
        <ZonePill zone={c.zone} text={`${c.score} — ${c.action}`} />
      ) : (
        <span className="text-[10px] underline">Évaluer la criticité</span>
      )}
    </Link>
  );
}
