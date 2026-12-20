import { useLocalStorage } from "~/hooks/useLocalStorage";
import { botTeamStorageKey } from "~/projectProfileStorage";
import { useUiStateStore } from "~/uiStateStore";
import { BotTeam, botKey, editBotTeam, type BotTeamEdit } from "./botTeams";

export function useBotTeam(profileId: string | null) {
  const [stored, save] = useLocalStorage(botTeamStorageKey(profileId ?? ""), [], BotTeam);
  const members = [...new Map(stored.map((ref) => [botKey(ref), ref])).values()];
  function edit(change: BotTeamEdit) {
    if (!useUiStateStore.getState().projectProfiles.some(({ id }) => id === profileId)) return;
    save((current) => editBotTeam(current, change));
  }
  return { members, edit };
}

export function useActiveBotTeam() {
  const profile = useUiStateStore((state) =>
    state.projectProfiles.find(({ id }) => id === state.activeProjectProfileId),
  );
  const { members } = useBotTeam(profile?.id ?? null);
  return profile && members.length ? { profile, members } : null;
}
