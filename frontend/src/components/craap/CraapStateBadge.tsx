import type { CraapEffectiveStateValue } from '../../types/craap';
import { CRAAP_STATE_LABEL, CRAAP_STATE_STYLE } from '../../utils/craap';

export default function CraapStateBadge({
  state,
  large = false,
}: {
  state: CraapEffectiveStateValue;
  large?: boolean;
}) {
  const style = CRAAP_STATE_STYLE[state];
  return (
    <span
      className={`inline-flex items-center font-semibold rounded-full whitespace-nowrap ${
        large ? 'text-xs px-3 py-1' : 'text-[11px] px-2 py-0.5'
      }`}
      style={{
        color: style.color,
        background: style.bg,
        border: `1px solid ${style.border}`,
      }}
      data-testid={`craap-state-${state}`}
    >
      {CRAAP_STATE_LABEL[state]}
    </span>
  );
}
