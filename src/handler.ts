/**
 * Authoritative server handler for the co-op starter.
 *
 * The server owns the whole simulation — enemy spawning, movement, damage, the
 * shared base. Clients only send movement intents; everything else is derived
 * here each tick and snapshotted to all players. The handler is thin and
 * delegates the game math to the pure {@link stepWorld} in `./logic`.
 */
import { defineRoom } from '@plot/handler';
import type { HandlerContext } from '@plot/handler';
import { stepPlayer, stepWorld, type World } from './logic';

/** The full authoritative state is just the simulated world. */
export type State = World;

/** Messages clients may send. Only movement intents are accepted. */
export type Msg = { kind: 'move'; dx: number; dy: number; dt: number };

/** Server tick length in seconds (tickRate 20 → 50ms). */
const DT = 1 / 20;

/**
 * Per-room RNG seeded from the tick so spawns vary between runs but never read
 * wall-clock time (spawning is tick-driven, per the Plot timing contract).
 */
function makeRand(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0xffffffff;
  };
}

/** Place a new player near the base, offset by index so they don't stack. */
function spawnPlayerPos(index: number): { x: number; y: number } {
  const angle = (index * Math.PI) / 3;
  const r = 120;
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
}

export default defineRoom<State, Msg>({
  initialState: {
    players: {},
    enemies: {},
    baseHp: 100,
    tick: 0,
    score: 0,
  },
  channels: {
    state: { reliable: true, ordered: true },
    event: { reliable: true, ordered: true },
  },
  tickRate: 20,

  onJoin(player, ctx: HandlerContext<State>) {
    const index = Object.keys(ctx.state.players).length;
    ctx.state.players[player.id] = { pos: spawnPlayerPos(index), hp: 100 };
  },

  onMessage(player, msg, ctx: HandlerContext<State>) {
    if (msg.kind !== 'move') return;
    const p = ctx.state.players[player.id];
    if (p === undefined) return;
    const dt = Number.isFinite(msg.dt) ? Math.max(0, Math.min(msg.dt, 0.1)) : 0;
    p.pos = stepPlayer(p.pos, msg.dx, msg.dy, dt);
  },

  onTick(ctx: HandlerContext<State>) {
    const s = ctx.state;
    s.tick += 1;
    stepWorld(s, DT, makeRand(s.tick));
  },

  onLeave(player, ctx: HandlerContext<State>) {
    delete ctx.state.players[player.id];
  },
});
