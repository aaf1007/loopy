import {
  botCharacter,
  characterAvatar,
  type Appearance,
} from "@t3tools/client-runtime/bot-mascots";
import { BOT_COLORS, BOT_FACES } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { PixelMascot } from "./PixelMascot";

export function CharacterPicker({
  profile,
  change,
}: {
  profile: Appearance;
  change: (value: Appearance) => void;
}) {
  const gt = useGT();
  const selected = botCharacter(profile);
  const color = selected?.color ?? BOT_COLORS[0];
  const colors = [
    gt("Slate"),
    gt("Tangerine"),
    gt("Violet"),
    gt("Clover green"),
    gt("Blue"),
    gt("Sky"),
    gt("Coral"),
    gt("Honey"),
    gt("Berry"),
    gt("Iris"),
  ];
  return (
    <div data-messenger="characters">
      <fieldset>
        <legend>{gt("Character")}</legend>
        <div className="character-faces">
          {BOT_FACES.map((face) => (
            <Tooltip key={face}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={face}
                    aria-pressed={face === selected?.face}
                    onClick={() => change(characterAvatar({ face, color }))}
                  >
                    <PixelMascot avatar={{ face, color }} size={29} />
                  </button>
                }
              />
              <TooltipPopup>{face}</TooltipPopup>
            </Tooltip>
          ))}
        </div>
      </fieldset>
      <div className="character-colors" role="group" aria-label={gt("Character color")}>
        {BOT_COLORS.map((tone, index) => (
          <Tooltip key={tone}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={colors[index]}
                  aria-pressed={tone === selected?.color}
                  onClick={() =>
                    change(characterAvatar({ face: selected?.face ?? "Sunny", color: tone }))
                  }
                >
                  <span style={{ background: tone }}>
                    {tone === selected?.color && <CheckIcon size={13} strokeWidth={3} />}
                  </span>
                </button>
              }
            />
            <TooltipPopup>{colors[index]}</TooltipPopup>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
