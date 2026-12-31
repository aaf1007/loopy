import { type AppId, AppMark } from "./AppMark";

export function AppHeader({ id, name, tip }: { id: AppId; name: string; tip: string }) {
  return (
    <div className="flex flex-col items-center text-center">
      <AppMark app={id} size={36} />
      <h2 className="mt-2 font-semibold tracking-tight">{name}</h2>
      <p className="messenger-note mt-1 mb-1.75">{tip}</p>
    </div>
  );
}
