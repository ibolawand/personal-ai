// Aria stays awake all day (no sleeping / zZz mode). In standby companion mode she keeps her eyes open and stays active.
export function resting() {
  return false;
}

export function sleepAction() {
  return null;
}

// Finish getting up even if the next awake state is idle (a closed microphone).
export function wakeAction({ waking, seated, perched, jumping }) {
  if (!waking) return null;
  if (perched && !jumping) return { hopDown: true };
  if (seated) return { stand: true };
  return null;
}

// Companion and standby stay open to activity (no quiet sleep mode).
export function sleepAllowsActivity() {
  return true;
}
