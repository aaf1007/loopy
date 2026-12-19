// M1 stub: M2 replaces this file with the real New workflow dialog; keep the export and props.
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

export function WorkflowCreateDialog({
  environmentId,
  projectId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt("New workflow")}</DialogTitle>
          <DialogDescription>
            <T>Build it step by step on a blank canvas.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            onClick={() =>
              void navigate({ to: "/studio", search: { env: environmentId, project: projectId } })
            }
          >
            <T>Start from scratch</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
