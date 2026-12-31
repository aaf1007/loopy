import { type ReactNode, useId } from "react";

export function MessengerSwitch({
  label,
  detail,
  checked,
  disabled,
  change,
}: {
  label: string;
  detail: ReactNode;
  checked: boolean;
  disabled?: boolean;
  change: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      className="messenger-setting"
      aria-label={label}
      aria-checked={checked}
      aria-describedby={id}
      disabled={disabled}
      onClick={() => change(!checked)}
    >
      <span className="min-w-0 flex-1">
        {label}
        <span id={id} className="block">
          {detail}
        </span>
      </span>
      <span aria-hidden="true" className="messenger-toggle" />
    </button>
  );
}
