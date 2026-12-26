export const TYPING_DOTS = 3;
const STEP_MS = 320;

/** Lights one dot at a time, then none for a step. */
export function startTypingDotSteps(progress: { setValue(value: number): void }): () => void {
  let step = 0;
  progress.setValue(step);
  const timer = setInterval(() => {
    step = (step + 1) % (TYPING_DOTS + 1);
    progress.setValue(step);
  }, STEP_MS);
  return () => clearInterval(timer);
}
