import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function Choice<T extends string>({
  label,
  options,
  value,
  disabled,
  change,
}: {
  label: string;
  options: Record<T, string>;
  value: T;
  disabled: boolean;
  change: (value: T) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
      <span>{label}</span>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) change(next);
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue>{options[value]}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {(Object.keys(options) as T[]).map((key) => (
            <SelectItem key={key} value={key}>
              {options[key]}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
