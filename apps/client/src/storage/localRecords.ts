import {
  KART_CONFIGS,
  PHYSICS_VERSION,
  type GhostRecording,
  type KartClassId,
  type KartTuning,
} from '@apex/shared';

function ghostStorageKey(trackId: string, kartId: KartClassId): string {
  return `apex_ghost_${PHYSICS_VERSION}_${trackId}_${kartId}`;
}

export function loadSavedGhost(trackId: string, kartId: KartClassId): GhostRecording | null {
  try {
    const raw = localStorage.getItem(ghostStorageKey(trackId, kartId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GhostRecording;
    if (parsed.physicsVersion !== PHYSICS_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveGhost(rec: GhostRecording): void {
  try {
    localStorage.setItem(ghostStorageKey(rec.trackId, rec.kartId), JSON.stringify(rec));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSavedTuning(kartId: KartClassId): KartTuning {
  const defaults = { ...KART_CONFIGS[kartId].defaultTuning };
  try {
    const raw = localStorage.getItem(`apex_tuning_${kartId}`);
    if (!raw) return defaults;
    return { ...defaults, ...(JSON.parse(raw) as Partial<KartTuning>) };
  } catch {
    return defaults;
  }
}

export function saveTuning(kartId: KartClassId, tuning: KartTuning): void {
  try {
    localStorage.setItem(`apex_tuning_${kartId}`, JSON.stringify(tuning));
  } catch {
    // ignore storage quota errors
  }
}
