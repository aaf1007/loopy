import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import * as Record from "effect/Record";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import {
  readNotificationFocusId,
  setNotificationFocus,
  subscribeNotificationFocus,
} from "../../notificationFocus";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  NOTIFICATION_STATE_LABELS,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  return (
    <>
      <ThreadNotificationSettings />
      <NotificationStatesSettings />
      <NotificationFocusSettings />
    </>
  );
}

const NOTIFICATION_STATES = Record.keys(NOTIFICATION_STATE_LABELS);

function NotificationStatesSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting()("notification-states");
  const states = useScopedSettings((settings) => settings.notificationStates);
  const updateSettings = useUpdateScopedSettings();
  const enabled = NOTIFICATION_STATES.filter((state) => states[state]).length;
  const total = NOTIFICATION_STATES.length;

  return (
    <SettingsRow
      {...setting}
      description={gt(
        "Choose which thread updates can send system alerts, sounds and in-app notifications on this device.",
      )}
      resetAction={
        enabled === total ? null : (
          <SettingResetButton
            ariaLabel={gt("Reset {title} to default", { title: setting.title })}
            onClick={() =>
              updateSettings({ notificationStates: DEFAULT_UNIFIED_SETTINGS.notificationStates })
            }
          />
        )
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between sm:w-56"
                aria-label={gt("Notify me about: {enabled} of {total} on", { enabled, total })}
              />
            }
          >
            <T>
              <Var>{enabled}</Var> of <Var>{total}</Var> on
            </T>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {NOTIFICATION_STATES.map((state) => (
              <MenuCheckboxItem
                key={state}
                checked={states[state]}
                onCheckedChange={(checked) =>
                  updateSettings({ notificationStates: { ...states, [state]: checked } })
                }
              >
                {m(NOTIFICATION_STATE_LABELS[state])}
              </MenuCheckboxItem>
            ))}
          </MenuPopup>
        </Menu>
      }
    />
  );
}

function NotificationFocusSettings() {
  const gt = useGT();
  const setting = useSearchableSetting()("notification-focus");
  const profiles = useUiStateStore((state) => state.projectProfiles);
  const id = useSyncExternalStore(subscribeNotificationFocus, readNotificationFocusId);
  const focused = profiles.find((profile) => profile.id === id);
  const [saveFailed, setSaveFailed] = useState(false);
  const off = gt("Off", { $context: "notification setting, no notifications or sound" });

  return (
    <SettingsRow
      {...setting}
      description={
        saveFailed
          ? gt("Could not save focus on this device.")
          : profiles.length === 0
            ? gt("Save a project profile to quiet completion alerts from other projects.")
            : gt(
                "Quiet completion alerts outside this profile in all windows. Approval requests, questions and failures still follow your notification settings.",
              )
      }
      control={
        <div className="w-full sm:w-56">
          <Select
            value={focused?.id ?? ""}
            disabled={profiles.length === 0}
            onValueChange={(value) => {
              if (value !== null) setSaveFailed(!setNotificationFocus(value || null));
            }}
          >
            <SelectTrigger size="sm" aria-label={setting.title} title={focused?.name ?? off}>
              <SelectValue>{focused?.name ?? off}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="">{off}</SelectItem>
              {profiles.map((profile) => (
                <SelectItem key={profile.id} value={profile.id}>
                  <span className="wrap-anywhere">{profile.name}</span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

function ThreadNotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        permissionMessage ??
        gt(
          "System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while Loopy is open.",
        )
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            setPermissionMessage(null);
            if (hasNotificationSound(value)) unlockNotificationAudio();
            if (hasDesktopNotifications(value)) {
              if (typeof Notification === "undefined" || !window.isSecureContext) {
                setPermissionMessage(
                  gt(
                    "Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.",
                  ),
                );
                return;
              }
              setRequesting(true);
              const permission = await settlePromise(() => Notification.requestPermission());
              setRequesting(false);
              if (permission._tag === "Failure") {
                setPermissionMessage(
                  gt(
                    "Notifications are unavailable in this browser. Sound only is still available.",
                  ),
                );
                return;
              }
              if (permission.value !== "granted") {
                setPermissionMessage(
                  gt(
                    "Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.",
                  ),
                );
                return;
              }
            }
            updateSettings({ notificationMode: value });
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-56"
            aria-label={gt("Thread notifications")}
          >
            <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
              <SelectItem key={value} hideIndicator value={value}>
                {m(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
