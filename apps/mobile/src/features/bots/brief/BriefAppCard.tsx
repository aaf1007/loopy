import { formatBriefEnd, formatHostTime, type HostTimes } from "@t3tools/client-runtime/bot-jobs";
import type { BriefDraftInput } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import type { AppItem, ReplyEdit } from "./briefSources";
import { appTimes, replyState, type ReplyContext } from "./replyState";

export type ReplyActions = {
  busy: boolean;
  onEdit: (item: AppItem, edit: ReplyEdit | null) => void;
  onSave: (item: AppItem, input: BriefDraftInput, reviewKey: string) => Promise<boolean>;
};

type Props = ReplyActions & { item: AppItem; context: ReplyContext };

export function briefDate(at: string, times: HostTimes) {
  return formatHostTime(times, at, { dateStyle: "medium", timeStyle: "short" });
}

export function BriefAppCard(props: Props) {
  const gt = useGT();
  const { item, context } = props;
  const times = appTimes(context);
  const { source, saved, entry, related, edit } = item;
  const [open, setOpen] = useState(!!edit);
  const mail = saved?.mail;
  const receipt = mail && mail.state !== "review";
  const status =
    mail && (receipt || !edit)
      ? mail.state === "review"
        ? gt("Review email")
        : mail.state === "unknown"
          ? gt("No confirmation. Check Gmail before trying again.")
          : mail.envelope.operation === "send"
            ? gt("Email sent.")
            : gt("Draft saved in Gmail.")
      : null;
  const fromMail = source.kind === "mail" && !source.sample;
  const [sender, ...lines] = fromMail && entry ? entry.excerpt.split("\n") : [];
  const preview = fromMail ? lines.join(" ") : entry?.excerpt;
  const title = entry?.title ?? saved?.title ?? gt("Private reply");
  const date = (at: string) => briefDate(at, times);
  const when = (event: NonNullable<AppItem["entry"]>) =>
    event.allDay
      ? gt("{date} · All day", {
          date: formatHostTime(times, event.at, { dateStyle: "medium" }),
        })
      : event.end
        ? gt("{start} – {end}", {
            start: date(event.at),
            end: formatBriefEnd(times, { start: event.at, end: event.end }),
          })
        : date(event.at);

  return (
    <View className="rounded-[20px] bg-grouped-card">
      <Pressable
        className="min-h-14 flex-row items-center gap-3 p-4 active:opacity-70"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        <View className="flex-1 gap-1">
          {entry && !source.sample && (
            <View className="flex-row items-center gap-1.5">
              <SymbolView
                name={fromMail ? "envelope.badge" : "calendar.badge.clock"}
                accessibilityLabel={source.label}
                size={15}
                tintColorClassName="accent-icon-muted"
              />
              <Text className="flex-1 text-sm text-foreground-muted">
                {sender || source.account} · {when(entry)}
              </Text>
            </View>
          )}
          <Text className="font-t3-medium text-base">{title}</Text>
          {!open && !!preview && (
            <Text numberOfLines={2} className="text-sm text-foreground-muted">
              {preview}
            </Text>
          )}
          {status && (
            <Text
              className={
                mail?.state === "unknown"
                  ? "text-sm font-t3-medium text-warning-foreground"
                  : "text-sm font-t3-medium"
              }
            >
              {status}
            </Text>
          )}
          {!status && (edit || saved) && (
            <Text className="text-sm font-t3-medium">
              {edit ? gt("Unsaved reply") : gt("Kept reply")}
            </Text>
          )}
          {(!entry || source.sample) && (
            <Text className="text-sm text-foreground-muted">
              {source.label} · {entry ? when(entry) : gt("Message unavailable")}
            </Text>
          )}
          {entry?.meeting && (
            <Text>{gt("Requested for {time}", { time: date(entry.meeting.start) })}</Text>
          )}
          {entry?.due && <Text>{gt("Due {time}", { time: date(entry.due) })}</Text>}
          {related.length > 0 && (
            <Text>
              {gt("Overlaps with {event}", {
                event: related.map((record) => record.entry.title).join(", "),
              })}
            </Text>
          )}
        </View>
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          aria-hidden
          size={15}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {open && (
        <View className="gap-3 px-4 pb-4">
          <Text className="text-sm text-foreground-muted">
            {source.label} · {source.account}
          </Text>
          {preview ? <Text>{preview}</Text> : null}
          {related.map((record) => (
            <View
              key={record.source.key + ":" + record.entry.id}
              className="gap-1 border-l-2 border-border pl-3"
            >
              <Text className="font-t3-medium">{record.entry.title}</Text>
              <Text className="text-sm text-foreground-muted">
                {record.source.account} · {when(record.entry)}
              </Text>
              {record.entry.excerpt ? <Text>{record.entry.excerpt}</Text> : null}
            </View>
          ))}
          {mail && saved && (receipt || !edit) && (
            <View className="gap-2 rounded-2xl bg-subtle p-3">
              <Text selectable>
                {gt("From")} · {mail.envelope.from}
              </Text>
              <Text selectable>
                {gt("To")} · {mail.envelope.to}
              </Text>
              <Text selectable>
                {gt("Subject")} · {mail.envelope.subject}
              </Text>
              <Text selectable className="text-base">
                {saved.text}
              </Text>
            </View>
          )}
          {receipt && !edit && (
            <ReceiptActions
              key={saved.version + ":" + mail.state}
              {...props}
              collapse={() => setOpen(false)}
            />
          )}
          {receipt && edit && (
            <View className="gap-2">
              <Text className="font-t3-medium">{gt("Unsaved reply")}</Text>
              <Text selectable>{edit.text}</Text>
              <Button
                label={gt("Use latest")}
                disabled={props.busy}
                onPress={() => props.onEdit(item, null)}
              />
            </View>
          )}
          {source.kind === "mail" && !receipt && <ReplyEditor {...props} />}
        </View>
      )}
    </View>
  );
}

function ReceiptActions({
  item,
  context,
  busy,
  onSave,
  collapse,
}: Props & { collapse: () => void }) {
  const gt = useGT();
  const [asked, ask] = useState(false);
  const { dismiss, reviewKey } = replyState(item, context);
  if (!dismiss) return null;
  if (!asked)
    return <Button tone="text" disabled={busy} label={gt("Dismiss")} onPress={() => ask(true)} />;
  return (
    <View className="gap-2">
      <Text>{gt("Remove this receipt from Loopy? This won’t change anything in Gmail.")}</Text>
      <View className="flex-row flex-wrap gap-2">
        <Button disabled={busy} label={gt("Cancel")} onPress={() => ask(false)} />
        <Button
          tone="danger"
          disabled={busy}
          label={item.saved?.mail?.state === "unknown" ? gt("I checked Gmail") : gt("Remove")}
          onPress={async () => {
            if (await onSave(item, dismiss, reviewKey)) collapse();
          }}
        />
      </View>
    </View>
  );
}

function ReplyEditor({ item, context, busy, onEdit, onSave }: Props) {
  const gt = useGT();
  const { edit, saved, entry } = item;
  const state = replyState(item, context);
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [discard, setDiscard] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const review = state.needsReview && reviewed !== state.reviewKey;
  const suggested = state.suggested
    ? gt("Could we meet at {time} instead?", {
        time: briefDate(state.suggested, appTimes(context)),
      })
    : entry?.meeting
      ? gt("Could we find another time? I’ll check my calendar and get back to you.")
      : gt("Thanks for reaching out. I’ll take a look and follow up.");
  const text = edit?.text ?? saved?.text ?? suggested;
  const keep = state.change("keep", text, reviewed);
  const remove = async () => {
    const input = state.change("discard", "", reviewed);
    if (saved && (!input || !(await onSave(item, input, state.reviewKey)))) return;
    if (!saved) onEdit(item, null);
    setDismissed(true);
    setDiscard(null);
  };
  const discardActions =
    discard === state.reviewKey ? (
      <>
        <Text>
          {saved ? gt("Discard the saved draft and your edits?") : gt("Discard your edits?")}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <Button
            disabled={busy}
            label={gt("Cancel")}
            tone="outline"
            onPress={() => setDiscard(null)}
          />
          <Button
            disabled={busy}
            tone="danger"
            label={gt("Discard draft")}
            onPress={() => void remove()}
          />
        </View>
      </>
    ) : null;
  if (!edit && saved?.mail?.state === "review") {
    const sending = saved.mail.envelope.operation === "send";
    const { confirm } = state;
    if (discardActions) return discardActions;
    return (
      <View className="gap-3">
        <Text className="font-t3-medium">
          {confirm
            ? sending
              ? gt("Send this reply?")
              : gt("Save this draft in Gmail?")
            : state.needsReview
              ? gt("The source or draft changed. Review it before trying again.")
              : gt("Access changed. Check the account and review again.")}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <Button
            disabled={busy}
            tone="outline"
            label={sending ? gt("Don’t send") : gt("Discard")}
            onPress={() => setDiscard(state.reviewKey)}
          />
          <Button
            disabled={busy}
            label={gt("Edit")}
            onPress={() => onEdit(item, state.localEdit(saved.text))}
          />
          {confirm && (
            <Button
              disabled={busy}
              tone="contrast"
              label={sending ? gt("Send email") : gt("Save in Gmail")}
              onPress={() => void onSave(item, confirm, state.reviewKey)}
            />
          )}
        </View>
      </View>
    );
  }
  if (dismissed && !saved && !edit)
    return <Button label={gt("New draft")} onPress={() => setDismissed(false)} />;

  return (
    <View className="gap-3">
      <Text className="font-t3-medium">{gt("Private reply")}</Text>
      {state.conflict || review ? (
        <Text className="rounded-2xl bg-subtle p-3 text-base">{text}</Text>
      ) : (
        <AppTextInput
          accessibilityLabel={gt("Private reply")}
          value={text}
          multiline
          maxLength={4000}
          autoComplete="off"
          importantForAutofill="no"
          autoCorrect={false}
          spellCheck={false}
          textContentType="none"
          editable={!busy}
          scrollEnabled={false}
          className="min-h-28"
          textAlignVertical="top"
          onChangeText={(value) => {
            setDiscard(null);
            onEdit(item, state.localEdit(value));
          }}
        />
      )}
      {state.conflict && edit ? (
        <>
          <Text accessibilityRole="alert">
            {saved
              ? gt("This draft changed on another device. Choose which version to edit.")
              : gt("This draft was discarded on another device.")}
          </Text>
          {saved && <Text className="border-l-2 border-border pl-3">{saved.text}</Text>}
          <View className="flex-row flex-wrap gap-2">
            <Button disabled={busy} label={gt("Use latest")} onPress={() => onEdit(item, null)} />
            <Button
              disabled={busy}
              label={gt("Use my edit")}
              onPress={() => onEdit(item, { ...edit, version: state.version })}
            />
          </View>
        </>
      ) : (
        <>
          {review && (
            <View accessibilityLiveRegion="polite" className="gap-2">
              {state.missing ? (
                <Text>
                  {gt("Message unavailable. Review your text before copying or discarding it.")}
                </Text>
              ) : state.changed ? (
                <Text>{gt("A newer reply arrived. Review your draft before using it.")}</Text>
              ) : null}
              {state.scheduleChanged && (
                <Text>{gt("Calendar availability changed. Check the time in your reply.")}</Text>
              )}
              {state.recheck && (
                <Text>{gt("Check the latest checkout result before using this reply.")}</Text>
              )}
              <Button
                disabled={busy}
                label={gt("I reviewed it")}
                onPress={() => setReviewed(state.reviewKey)}
              />
            </View>
          )}
          {discardActions ?? (
            <View className="flex-row flex-wrap gap-2">
              <Button
                disabled={!keep || busy}
                tone="contrast"
                label={gt("Keep")}
                onPress={() => {
                  if (keep) void onSave(item, keep, state.reviewKey);
                }}
              />
              <Button
                disabled={busy}
                tone="outline"
                label={gt("Discard")}
                onPress={() => setDiscard(state.reviewKey)}
              />
            </View>
          )}
          <Text className="text-sm text-foreground-muted">
            {gt("Only on this host. Nothing is sent.")}
          </Text>
        </>
      )}
    </View>
  );
}
