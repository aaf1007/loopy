import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { m } from "../../../i18n/messages";
import type { GitRepositoryTarget } from "../../../state/thread-git-target";
import { useRepositorySetup } from "../../../state/use-repository-setup";
import type { RepositorySetupAction } from "./RepositorySetupSection.logic";

export function RepositorySetupSection(props: {
  readonly action: RepositorySetupAction;
  readonly repository: GitRepositoryTarget | undefined;
  readonly canWriteSourceControl: boolean;
  readonly busy: boolean;
  readonly onPublish: () => void;
}) {
  const gt = useGT();
  const { initialize } = useRepositorySetup(props.repository);
  const [isInitializing, setIsInitializing] = useState(false);

  const initializeGit = async () => {
    setIsInitializing(true);
    const result = await initialize();
    setIsInitializing(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt("Git initialization failed"),
      thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
    );
  };

  return (
    <ListSection>
      {props.action === "initialize" ? (
        <ListActionRow
          icon="arrow.branch"
          label={isInitializing ? gt("Initializing...") : gt("Initialize Git")}
          description={
            props.canWriteSourceControl
              ? undefined
              : gt("This connection cannot change source control.")
          }
          loading={isInitializing}
          disabled={!props.canWriteSourceControl || props.busy}
          onPress={() => void initializeGit()}
        />
      ) : (
        <ListRow
          icon="arrow.up.circle"
          label={gt("Publish repository")}
          disabled={props.busy}
          onPress={props.onPublish}
        />
      )}
    </ListSection>
  );
}
