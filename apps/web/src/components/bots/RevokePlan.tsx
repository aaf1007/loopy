import { useGT } from "gt-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogPopup,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogClose,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

export function RevokePlan({ pending, onConfirm }: { pending: boolean; onConfirm: () => void }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="pill"
        variant="destructive-outline"
        disabled={pending}
        onClick={() => setOpen(true)}
      >
        {gt("Revoke")}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt("Revoke this plan?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt(
                "The latest report will be cleared. Your files stay on this host. To start again, approve a new plan.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="pill" />}>
              {gt("Cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              size="pill"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              {gt("Revoke plan")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
