import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  buildAddProjectRemoteSourceReadiness,
  sortAddProjectProviderSources,
} from "@t3tools/client-runtime/operations/projects";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthSourceControlWriteScope,
  type SourceControlCloneProtocol,
  type SourceControlProviderKind,
  type SourceControlPublishRepositoryResult,
  type SourceControlRepositoryVisibility,
} from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { FitSheet } from "../../../components/ui/FitSheet";
import { FormField, FormSection } from "../../../components/ui/FormSection";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { SheetIntro } from "../../../components/ui/SheetIntro";
import { m } from "../../../i18n/messages";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { useEnvironmentServerConfig } from "../../../state/entities";
import { useEnvironmentScope } from "../../../state/session";
import { sourceControlEnvironment } from "../../../state/sourceControl";
import {
  gitRepositoryTargetFromRoute,
  type GitRepositoryRouteParams,
} from "../../../state/thread-git-target";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useRepositorySetup } from "../../../state/use-repository-setup";
import { useSelectedThreadGitState } from "../../../state/use-selected-thread-git-state";
import { useThreadSelection } from "../../../state/use-thread-selection";
import { showGitActionResult } from "../../../state/use-vcs-action-state";
import { SourceControlIcon } from "../../projects/SourceControlIcon";
import { suggestAppAccessForRemote } from "../../projects/suggestAppAccess";
import { openSettings } from "../../settings/settings-navigation";

type GitPublishSheetProps = StaticScreenProps<
  {
    readonly environmentId: string;
    readonly threadId: string;
  } & GitRepositoryRouteParams
>;

export function GitPublishSheet(props: GitPublishSheetProps) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const repository = gitRepositoryTargetFromRoute(props.route.params);
  const { selectedThread } = useThreadSelection();
  const environmentId = selectedThread?.environmentId ?? null;
  const canWriteSourceControl = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const offered = useEnvironmentServerConfig(environmentId)?.settings.offeredSourceControlProviders;
  const { gitOperationLabel, sourceControlDiscovery: discovery } =
    useSelectedThreadGitState(repository);
  const { publish } = useRepositorySetup(repository);
  const checkAppAccess = useAtomCommand(sourceControlEnvironment.checkAppAccess, {
    reportFailure: false,
    reportDefect: false,
  });

  const [pickedProvider, setPickedProvider] = useState<SourceControlProviderKind | null>(null);
  const [typedPath, setTypedPath] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<SourceControlRepositoryVisibility>("private");
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [remoteName, setRemoteName] = useState("origin");
  const [protocol, setProtocol] = useState<SourceControlCloneProtocol>("ssh");
  const [isPublishing, setIsPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState<SourceControlPublishRepositoryResult | null>(null);
  // State lags a render behind, so a double tap could create two repositories.
  const publishingRef = useRef(false);

  const isDiscovering = discovery.data === null && discovery.error === null;
  const readiness = buildAddProjectRemoteSourceReadiness(discovery.data, messages);
  const providers = sortAddProjectProviderSources(readiness, offered);
  const readyProviders = providers.filter((kind) => readiness(kind).ready);
  const provider =
    readyProviders.find((kind) => kind === pickedProvider) ?? readyProviders[0] ?? null;
  const definition = sourceControlClients.get(provider ?? undefined);
  const auth = discovery.data?.sourceControlProviders.find((item) => item.kind === provider)?.auth;
  const account = auth ? Option.getOrNull(auth.account) : null;
  const path = typedPath ?? (account ? `${account}/` : "");
  const [owner = "", ...name] = path.trim().split("/");
  const canPublish =
    canWriteSourceControl &&
    provider !== null &&
    gitOperationLabel === null &&
    owner.trim().length > 0 &&
    name.join("/").trim().length > 0;

  const publishedCopy = (result: SourceControlPublishRepositoryResult) =>
    result.status === "pushed"
      ? {
          title: gt("Repository published"),
          description: gt("{branch} is now live on {provider}.", {
            branch: result.branch,
            provider: sourceControlClients.get(result.repository.provider).pickerLabel,
          }),
        }
      : {
          title: gt("Repository created"),
          description: gt(
            'Remote "{remote}" is set up. Make a commit and push it to share your code.',
            { remote: result.remoteName },
          ),
        };

  const submit = async () => {
    if (!canPublish || selectedThread === null || publishingRef.current) return;
    const threadRef = {
      environmentId: selectedThread.environmentId,
      threadId: selectedThread.id,
    };
    publishingRef.current = true;
    setIsPublishing(true);
    setError(null);
    const result = await publish({
      provider,
      repository: path.trim(),
      visibility,
      remoteName: remoteName.trim() || "origin",
      protocol,
    });
    publishingRef.current = false;
    setIsPublishing(false);
    // Publishing outlives a closed sheet; the thread then says how it went.
    const isClosed = !navigation.isFocused();
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const message =
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred.");
      setError(message);
      if (isClosed) {
        showGitActionResult({
          threadRef,
          type: "error",
          title: gt("Publish failed"),
          description: message,
        });
      }
      return;
    }
    setPublished(result.value);
    if (isClosed) {
      showGitActionResult({ threadRef, type: "success", ...publishedCopy(result.value) });
    }
    void suggestAppAccessForRemote(checkAppAccess, threadRef.environmentId, result.value.remoteUrl);
  };

  const header = (
    <SheetHeader
      title={gt("Publish repository")}
      subtitle={repository?.name}
      onClose={() => navigation.goBack()}
    />
  );

  if (published !== null) {
    return (
      <FitSheet header={header} contentContainerClassName="px-5 pt-4 gap-5">
        <SheetIntro {...publishedCopy(published)} />
        <Text selectable className="text-center text-sm text-foreground-muted">
          {published.repository.nameWithOwner}
        </Text>
        <View className="gap-2">
          <Button label={gt("Done")} tone="primary" fullWidth onPress={() => navigation.goBack()} />
          <Button
            label={gt("Open on {provider}", {
              provider: sourceControlClients.get(published.repository.provider).pickerLabel,
            })}
            icon="safari"
            fullWidth
            onPress={() => void tryOpenExternalUrl(published.repository.url)}
          />
        </View>
      </FitSheet>
    );
  }

  return (
    <FitSheet
      avoidsKeyboard
      header={header}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerClassName="px-5 pt-4 gap-5"
      footer={
        <Button
          label={isPublishing ? gt("Publishing...") : gt("Publish", { $context: "verb" })}
          tone="primary"
          fullWidth
          loading={isPublishing}
          disabled={!canPublish}
          onPress={() => void submit()}
        />
      }
    >
      <ListSection title={gt("Provider")}>
        {providers.map((kind, index) => {
          const { icon, pickerLabel } = sourceControlClients.get(kind);
          const { ready, hint } = readiness(kind);
          const leading = <SourceControlIcon icon={icon} size={22} colorClassName="accent-icon" />;
          return ready || isDiscovering ? (
            <ListChoiceRow
              key={kind}
              leading={leading}
              label={pickerLabel}
              description={isDiscovering ? gt("Checking status") : undefined}
              selected={kind === provider}
              separated={index > 0}
              disabled={isDiscovering || isPublishing}
              onPress={() => {
                setPickedProvider(kind);
                setTypedPath(null);
              }}
            />
          ) : (
            <ListRow
              key={kind}
              leading={leading}
              label={pickerLabel}
              description={hint ?? undefined}
              disabled={isPublishing}
              onPress={() => openSettings(navigation, "SettingsEnvironmentSourceControl")}
            />
          );
        })}
      </ListSection>
      {provider !== null ? (
        <>
          <FormSection title={gt("Repository")}>
            <FormField
              accessibilityLabel={gt("Repository")}
              value={path}
              onChangeText={setTypedPath}
              placeholder={definition.repositoryPathHint}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isPublishing}
              returnKeyType="done"
            />
            <Text
              className="text-xs text-foreground-muted"
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {`${definition.publishHost(auth ? Option.getOrNull(auth.host) : null)}/${path.trim()}`}
            </Text>
          </FormSection>
          <ListSection title={gt("Visibility")}>
            <ListChoiceRow
              label={gt("Private")}
              description={gt("Only invited people")}
              selected={visibility === "private"}
              disabled={isPublishing}
              onPress={() => setVisibility("private")}
            />
            <ListChoiceRow
              label={gt("Public")}
              description={gt("Anyone on the web")}
              selected={visibility === "public"}
              separated
              disabled={isPublishing}
              onPress={() => setVisibility("public")}
            />
          </ListSection>
          <ListSection>
            <ListActionRow
              icon={isAdvancedOpen ? "chevron.up" : "chevron.down"}
              label={gt("Advanced", { $context: "publish dialog section of advanced options" })}
              onPress={() => setIsAdvancedOpen((open) => !open)}
            />
          </ListSection>
          {isAdvancedOpen ? (
            <>
              <FormSection title={gt("Remote", { $context: "git remote name" })}>
                <FormField
                  accessibilityLabel={gt("Remote", { $context: "git remote name" })}
                  value={remoteName}
                  onChangeText={setRemoteName}
                  placeholder="origin"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isPublishing}
                  returnKeyType="done"
                />
              </FormSection>
              <FormSection title={gt("Protocol")}>
                <SegmentedControl
                  options={[
                    { value: "ssh", label: "SSH" },
                    { value: "https", label: "HTTPS" },
                  ]}
                  selected={protocol}
                  onSelect={(next) => {
                    if (!isPublishing) setProtocol(next);
                  }}
                />
              </FormSection>
            </>
          ) : null}
        </>
      ) : null}
      {error !== null ? <ErrorBanner message={`${gt("Publish failed")}\n${error}`} /> : null}
    </FitSheet>
  );
}
