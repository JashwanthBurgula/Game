import type { KartClassId } from '../karts/configs.js';
import { clamp, type Quat, type Vec3 } from '../math/types.js';
import type { KartInput, KartSnapshotState, WeatherCondition } from '../physics/vehicle.js';
import type { TrackId } from '../tracks/registry.js';

export const PROTOCOL_VERSION = 1;
export const SERVER_TICK_HZ = 60;
export const SERVER_SUBSTEPS_PER_TICK = 2; // 2 * 120 Hz = 60 Hz
export const SNAPSHOT_RATE_HZ = 25;
export const MAX_ROOM_PLAYERS = 6;

export type RoomTrackId = TrackId | 'proving-ground';
export type TimeOfDay = 'sunrise' | 'noon' | 'sunset' | 'night';

export interface LobbyPlayerInfo {
  id: string;
  name: string;
  kartId: KartClassId;
  ready: boolean;
  isHost: boolean;
  connected: boolean;
  slotIndex: number;
}

export interface RoomSettings {
  trackId: RoomTrackId;
  laps: number;
  weather: WeatherCondition;
  timeOfDay: TimeOfDay;
  botsFillEmpty: boolean;
}

export interface RaceResultRow {
  id: string;
  name: string;
  isBot: boolean;
  kartId: KartClassId;
  place: number;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export interface QuantizedKartState {
  id: string;
  kartId: KartClassId;
  // Quantized to integers (1 mm pos/vel, 1e-4 quat, 1e-3 angvel)
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  ax: number;
  ay: number;
  az: number;
  st: number; // steerAngleRad * 10000
  lg: number; // prevLatG * 1000
  rpm: number; // integer RPM
  gear: number;
  rw: number; // rearAxleOmega * 100
  ce: number; // clutchEngagement * 1000
}

export interface UnpackedKartState {
  id: string;
  kartId: KartClassId;
  pos: Vec3;
  rot: Quat;
  linvel: Vec3;
  angvel: Vec3;
  steerAngleRad: number;
  prevLatG: number;
  rpm: number;
  gear: number;
  rearAxleOmega: number;
  clutchEngagement: number;
}

export interface ClientJoinMsg {
  type: 'join';
  protocolVersion: number;
  physicsVersion: string;
  intent?: 'create' | 'join';
  roomId?: string;
  trackId?: RoomTrackId;
  initialSettings?: Partial<RoomSettings>;
  name: string;
  kartId: KartClassId;
  clientUid?: string;
  sessionToken?: string;
  lobbyMode?: boolean;
  netemRttMs?: number;
  netemLossPct?: number;
}

export interface ClientLobbyUpdateMsg {
  type: 'lobby_update';
  ready?: boolean;
  kartId?: KartClassId;
  name?: string;
  settings?: Partial<RoomSettings>;
}

export interface ClientStartRaceMsg {
  type: 'start_race';
}

export interface ClientRematchMsg {
  type: 'rematch';
}

export interface ClientInputMsg {
  type: 'input';
  seq: number;
  throttle: number;
  brake: number;
  steer: number;
  shiftUp: boolean;
  shiftDown: boolean;
  nitro?: boolean;
  redundant?: Array<{
    seq: number;
    throttle: number;
    brake: number;
    steer: number;
    shiftUp: boolean;
    shiftDown: boolean;
    nitro?: boolean;
  }>;
}

export interface ClientPingMsg {
  type: 'ping';
  clientTimeMs: number;
}

export interface ClientStateMsg {
  type: 'client_state';
  seq: number;
  state: QuantizedKartState;
  lapNumber: number;
  progressFrac: number;
  hasStartedLap: boolean;
  finished: boolean;
  bestLapMs: number | null;
}

export type ClientToServerMsg =
  | ClientJoinMsg
  | ClientLobbyUpdateMsg
  | ClientStartRaceMsg
  | ClientRematchMsg
  | ClientInputMsg
  | ClientStateMsg
  | ClientPingMsg;

export interface ServerWelcomeMsg {
  type: 'welcome';
  protocolVersion: number;
  physicsVersion: string;
  playerId: string;
  sessionToken: string;
  roomId: string;
  trackId: RoomTrackId;
  serverTick: number;
  kartId: KartClassId;
  spawnPos: Vec3;
  spawnYawRad: number;
  isHost: boolean;
  authoritativeLocal?: boolean;
  phase: 'lobby' | 'countdown' | 'racing' | 'results';
  settings: RoomSettings;
}

export interface ServerRoomStateMsg {
  type: 'room_state';
  roomId: string;
  phase: 'lobby' | 'countdown' | 'racing' | 'results';
  countdownSec: number;
  hostId: string;
  settings: RoomSettings;
  players: LobbyPlayerInfo[];
  results: RaceResultRow[];
}

export interface ServerSnapshotMsg {
  type: 'snapshot';
  serverTick: number;
  serverTimeMs: number;
  phase: 'lobby' | 'countdown' | 'racing' | 'results';
  countdownSec: number;
  ackSeqs: Record<string, number>;
  karts: QuantizedKartState[];
}

export interface ServerPongMsg {
  type: 'pong';
  clientTimeMs: number;
  serverTimeMs: number;
}

export interface ServerErrorMsg {
  type: 'error';
  code: string;
  message: string;
}

export type ServerToClientMsg =
  | ServerWelcomeMsg
  | ServerRoomStateMsg
  | ServerSnapshotMsg
  | ServerPongMsg
  | ServerErrorMsg;

export function sanitizeKartInput(raw: Partial<KartInput>): KartInput {
  return {
    throttle: clamp(Number.isFinite(raw.throttle) ? Number(raw.throttle) : 0, 0, 1),
    brake: clamp(Number.isFinite(raw.brake) ? Number(raw.brake) : 0, 0, 1),
    steer: clamp(Number.isFinite(raw.steer) ? Number(raw.steer) : 0, -1, 1),
    shiftUp: Boolean(raw.shiftUp),
    shiftDown: Boolean(raw.shiftDown),
    nitro: Boolean(raw.nitro),
  };
}

export function packKartState(
  id: string,
  kartId: KartClassId,
  snap: KartSnapshotState
): QuantizedKartState {
  return {
    id,
    kartId,
    px: Math.round(snap.pos.x * 1000),
    py: Math.round(snap.pos.y * 1000),
    pz: Math.round(snap.pos.z * 1000),
    qx: Math.round(snap.rot.x * 10000),
    qy: Math.round(snap.rot.y * 10000),
    qz: Math.round(snap.rot.z * 10000),
    qw: Math.round(snap.rot.w * 10000),
    vx: Math.round(snap.linvel.x * 1000),
    vy: Math.round(snap.linvel.y * 1000),
    vz: Math.round(snap.linvel.z * 1000),
    ax: Math.round(snap.angvel.x * 1000),
    ay: Math.round(snap.angvel.y * 1000),
    az: Math.round(snap.angvel.z * 1000),
    st: Math.round(snap.steerAngleRad * 10000),
    lg: Math.round(snap.prevLatG * 1000),
    rpm: Math.round(snap.drivetrain.engineRpm),
    gear: snap.drivetrain.gear,
    rw: Math.round(snap.drivetrain.rearAxleOmega * 100),
    ce: Math.round(snap.drivetrain.clutchEngagement * 1000),
  };
}

export function unpackKartState(q: QuantizedKartState): UnpackedKartState {
  const qLen = Math.hypot(q.qx, q.qy, q.qz, q.qw) || 1;
  return {
    id: q.id,
    kartId: q.kartId,
    pos: { x: q.px / 1000, y: q.py / 1000, z: q.pz / 1000 },
    rot: {
      x: q.qx / qLen,
      y: q.qy / qLen,
      z: q.qz / qLen,
      w: q.qw / qLen,
    },
    linvel: { x: q.vx / 1000, y: q.vy / 1000, z: q.vz / 1000 },
    angvel: { x: q.ax / 1000, y: q.ay / 1000, z: q.az / 1000 },
    steerAngleRad: q.st / 10000,
    prevLatG: q.lg / 1000,
    rpm: q.rpm,
    gear: q.gear,
    rearAxleOmega: q.rw / 100,
    clutchEngagement: q.ce / 1000,
  };
}
