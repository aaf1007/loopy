import type { Model, Provider } from "../t3/thread.ts";

export function availableModel(providers: Provider[], selected?: Model) {
  return (
    !selected ||
    providers.some(
      (provider) =>
        provider.providerInstanceId === selected.instanceId &&
        provider.models.some((model) => model.id === selected.model),
    )
  );
}

export function ModelPicker({
  label,
  providers,
  selected,
  change,
  defaultName,
  disabled,
}: {
  label: string;
  providers: Provider[];
  selected?: Model;
  change: (model?: Model) => void;
  defaultName?: string;
  disabled?: boolean;
}) {
  const key = (instanceId: string, model: string) => JSON.stringify({ instanceId, model });
  const valid = availableModel(providers, selected);
  return (
    <div className="field">
      <label>
        {label}
        <select
          className="coding-model"
          value={selected ? key(selected.instanceId, selected.model) : ""}
          disabled={disabled}
          onChange={(event) =>
            change(event.target.value ? JSON.parse(event.target.value) : undefined)
          }
        >
          <option value="">T3 default{defaultName ? " · " + defaultName : ""}</option>
          {!valid && selected && (
            <option disabled value={key(selected.instanceId, selected.model)}>
              {selected.model} · Unavailable
            </option>
          )}
          {providers.map((provider) => (
            <optgroup key={provider.providerInstanceId} label={provider.displayName}>
              {provider.models.map((item) => (
                <option key={item.id} value={key(provider.providerInstanceId, item.id)}>
                  {item.label ?? item.id}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {!valid && (
        <p className="caution">
          T3 no longer offers this model. Choose another before starting a task.
        </p>
      )}
    </div>
  );
}
