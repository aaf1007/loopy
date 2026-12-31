import { useGT } from "gt-react";
import { BookmarkIcon, CheckIcon, CornerUpRightIcon } from "lucide-react";

export function SideActions({
  lead,
  name,
  shared,
  disabled,
  share,
  save,
}: {
  lead: string;
  name: string;
  shared: boolean;
  disabled: boolean;
  share: (() => void) | undefined;
  save: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="side-actions">
      {shared ? (
        <span role="status">
          <CheckIcon size={13} />
          {gt("Shared with {name}", { name: lead })}
        </span>
      ) : (
        share && (
          <button type="button" disabled={disabled} onClick={share}>
            <CornerUpRightIcon size={13} />
            {gt("Share with {name}", { name: lead })}
          </button>
        )
      )}
      {save && (
        <button
          type="button"
          disabled={disabled}
          onClick={save}
          aria-label={gt("Save a note for {name}", { name })}
        >
          <BookmarkIcon size={14} />
        </button>
      )}
    </div>
  );
}
