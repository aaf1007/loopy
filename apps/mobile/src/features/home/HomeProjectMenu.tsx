import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import type { ReactElement } from "react";

import { Menu } from "../../components/ui/Menu";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentServerConfigsAtom } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useProjectActions } from "../projects/useProjectActions";
import type { HomeProjectScope } from "./homeThreadList";

/** Opens a project's actions when its header is held. Actions this connection cannot do are left out. */
export function HomeProjectMenu({
  scope,
  children,
}: {
  readonly scope: HomeProjectScope;
  readonly children: ReactElement;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const actions = useProjectActions();
  const { representative, projects, allProjects } = scope;
  const operable = useEnvironmentsWithScope(allProjects, AuthOrchestrationOperateScope);
  const connected = useAtomValue(connectedEnvironmentIdsAtom);
  // Older servers drop pins, so their projects do not offer them. Offline machines stay in the
  // offer; the write says that they must connect first.
  const pinSupported = useAtomValue(environmentServerConfigsAtom, (configs) =>
    allProjects.every(
      ({ environmentId }) =>
        !connected.includes(environmentId) ||
        configs.get(environmentId)?.environment.capabilities.projectOrganization === true,
    ),
  );
  const canPin =
    pinSupported &&
    allProjects.every(
      ({ environmentId }) => !connected.includes(environmentId) || operable.has(environmentId),
    );
  const canChange = projects.every(({ environmentId }) => operable.has(environmentId));
  const hasCustomIcon = projects.some(
    (project) => project.projectIcon != null || project.faviconPath != null,
  );

  const menuActions: MenuAction[] = [
    { id: "open-work", title: gt("Open Work"), image: "square.grid.2x2" },
    { id: "copy-path", title: gt("Copy path"), image: "doc.on.doc" },
    ...(canPin
      ? [
          scope.pinned
            ? { id: "unpin", title: gt("Unpin project"), image: "pin.slash" }
            : { id: "pin", title: gt("Pin project"), image: "pin" },
        ]
      : []),
    ...(canChange
      ? [
          { id: "rename", title: gt("Rename project"), image: "square.and.pencil" },
          { id: "choose-icon", title: gt("Choose project icon"), image: "face.smiling" },
          ...(hasCustomIcon
            ? [
                {
                  id: "reset-icon",
                  title: gt("Reset project icon to default"),
                  image: "arrow.uturn.backward",
                },
              ]
            : []),
          {
            id: "remove",
            title:
              projects.length < allProjects.length ? gt("Remove checkout") : gt("Remove project"),
            image: "trash",
            attributes: { destructive: true },
          },
        ]
      : []),
  ];

  const handleAction = (event: string) => {
    if (event === "open-work")
      navigation.navigate("ProjectWork", {
        environmentId: representative.environmentId,
        projectId: representative.id,
      });
    if (event === "copy-path") copyTextWithHaptic(representative.workspaceRoot);
    if (event === "pin" || event === "unpin") void actions.setPinned(scope, event === "pin");
    if (event === "rename") actions.rename(scope);
    if (event === "choose-icon") actions.chooseIcon(scope);
    if (event === "reset-icon") void actions.resetIcon(scope);
    if (event === "remove") actions.remove(scope);
  };

  return (
    <Menu
      actions={menuActions}
      onPressAction={({ nativeEvent }) => handleAction(nativeEvent.event)}
      shouldOpenOnLongPress
    >
      {children}
    </Menu>
  );
}
