import type { CraapDimension, CraapDimensionName } from '../../types/craap';
import {
  CRAAP_DIMENSION_META,
  CRAAP_ORIGIN_LABEL,
  CRAAP_STATUS_LABEL,
  getDimensionDisplay,
} from '../../utils/craap';

const VERIFICATION_LABEL: Record<string, string> = {
  VERIFIED: 'Citation vérifiée',
  SOURCE_UNAVAILABLE: 'Source indisponible',
  NO_QUOTE: 'Sans citation',
};

export default function CraapDimensionCard({
  name,
  dimension,
}: {
  name: CraapDimensionName;
  dimension: CraapDimension;
}) {
  const meta = CRAAP_DIMENSION_META[name];
  const display = getDimensionDisplay(dimension);
  const anchors = dimension.anchors ?? [];

  return (
    <section
      className="rounded-2xl p-4"
      style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
      data-testid={`craap-dimension-${name}`}
    >
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <h3 className="text-sm font-bold text-white">{meta.label}</h3>
          <p className="text-[11px] mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
            {meta.description}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p
            className="text-lg font-bold leading-none"
            style={{ color: display.color }}
            data-testid={`craap-score-${name}`}
          >
            {display.scoreText}
          </p>
          <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
            {dimension.status} · {CRAAP_STATUS_LABEL[dimension.status]}
          </p>
        </div>
      </div>

      <p className="text-xs leading-relaxed mb-3" style={{ color: 'var(--va-text)' }}>
        {dimension.rationale || 'Aucune justification fournie.'}
      </p>

      <p className="text-[10px] mb-2" style={{ color: 'var(--va-text-muted)' }}>
        Origine : {CRAAP_ORIGIN_LABEL[dimension.origin] ?? dimension.origin}
      </p>

      <div>
        <p
          className="text-[10px] font-bold uppercase tracking-widest mb-1"
          style={{ color: 'var(--va-text-muted)' }}
        >
          Ancrages et citations
        </p>
        {anchors.length === 0 ? (
          <p className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
            Aucun ancrage.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {anchors.map((anchor, index) => (
              <li
                key={`${anchor.field}-${index}`}
                className="rounded-lg px-2.5 py-2 text-[11px]"
                style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
              >
                <p style={{ color: 'var(--va-text-secondary)' }}>
                  Champ : <span style={{ color: 'var(--va-text)' }}>{anchor.field}</span>
                  {anchor.verificationStatus
                    ? ` · ${VERIFICATION_LABEL[anchor.verificationStatus] ?? anchor.verificationStatus}`
                    : ''}
                </p>
                {anchor.quote && (
                  <p className="mt-1 italic" style={{ color: 'var(--va-text)' }}>
                    « {anchor.quote} »
                  </p>
                )}
                {anchor.note && (
                  <p className="mt-1" style={{ color: 'var(--va-text-muted)' }}>
                    Note : {anchor.note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
