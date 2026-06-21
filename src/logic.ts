/**
 * Pure, dependency-free game logic for the co-op starter.
 *
 * Nothing here imports from `@plot/*`: it is plain math over plain objects so it
 * can be unit-tested deterministically (inject `rand`) and run identically on
 * the authoritative server (the handler). The server owns enemy spawning,
 * movement and damage — this module is where that authority lives.
 */

/** A 2D position. */
export type Vec2 = { x: number; y: number };

/** Half-extent of the square arena. Valid coordinates are in `[-ARENA, ARENA]`. */
export const ARENA = 700;

/** The center base position (also where enemies head when no player exists). */
const BASE_POS: Vec2 = { x: 0, y: 0 };

/** Radius around the base within which an enemy "reaches" it. */
const BASE_RADIUS = 40;

/** How close a player must be to an enemy to auto-damage it. */
const PLAYER_RANGE = 90;

/** Damage one player deals per tick to its nearest in-range enemy. */
const PLAYER_DAMAGE = 5;

/** Enemy movement speed in units/second. */
const ENEMY_SPEED = 70;

/** Ticks between deterministic enemy spawns (~2s at tickRate 20). */
const SPAWN_INTERVAL_TICKS = 40;

/** Euclidean distance between two points. */
export function dist(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Clamp a scalar into `[lo, hi]`. */
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Advance a player by a direction `(dx, dy)` over `dt` seconds at `speed`,
 * clamped to the arena. The direction is normalized so diagonals are not
 * faster. Returns a new vector; the input is not mutated.
 */
export function stepPlayer(
  pos: Vec2,
  dx: number,
  dy: number,
  dt: number,
  speed = 200,
): Vec2 {
  let nx = dx;
  let ny = dy;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len > 0) {
    nx = dx / len;
    ny = dy / len;
  }
  const move = speed * dt;
  return {
    x: clamp(pos.x + nx * move, -ARENA, ARENA),
    y: clamp(pos.y + ny * move, -ARENA, ARENA),
  };
}

/**
 * Move `from` toward `to` by `speed * dt` units, never overshooting. Returns a
 * new vector; the input is not mutated.
 */
export function stepToward(from: Vec2, to: Vec2, speed: number, dt: number): Vec2 {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const step = speed * dt;
  if (d === 0 || step >= d) {
    return { x: to.x, y: to.y };
  }
  const t = step / d;
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/** One player: a position and remaining hit points. */
export type PlayerEntity = { pos: Vec2; hp: number };

/** One enemy: a position and remaining hit points. */
export type EnemyEntity = { pos: Vec2; hp: number };

/** The mutable, authoritative world the server simulates. */
export type World = {
  players: Record<string, PlayerEntity>;
  enemies: Record<string, EnemyEntity>;
  baseHp: number;
  tick: number;
  score: number;
};

/**
 * Create one enemy for spawn batch `n`. Enemies appear at a random point on the
 * arena's outer edge. `rand` (defaulting to `Math.random`) keeps spawning
 * deterministic for tests.
 */
export function spawnEnemy(n: number, rand: () => number = Math.random): EnemyEntity {
  const edge = Math.floor(rand() * 4) % 4;
  const along = (rand() * 2 - 1) * ARENA;
  let pos: Vec2;
  switch (edge) {
    case 0:
      pos = { x: -ARENA, y: along };
      break;
    case 1:
      pos = { x: ARENA, y: along };
      break;
    case 2:
      pos = { x: along, y: -ARENA };
      break;
    default:
      pos = { x: along, y: ARENA };
      break;
  }
  // Slowly escalate enemy HP with the spawn count.
  const hp = 20 + Math.floor(n / 5) * 5;
  return { pos, hp };
}

/** Find the nearest player to `p`, or `null` if there are no players. */
function nearestPlayer(world: World, p: Vec2): PlayerEntity | null {
  let best: PlayerEntity | null = null;
  let bestD = Infinity;
  for (const id in world.players) {
    const pl = world.players[id];
    if (pl === undefined) continue;
    const d = dist(pl.pos, p);
    if (d < bestD) {
      bestD = d;
      best = pl;
    }
  }
  return best;
}

/** Find the id of the nearest enemy to `p` within `range`, or `null`. */
function nearestEnemyInRange(world: World, p: Vec2, range: number): string | null {
  let best: string | null = null;
  let bestD = range;
  for (const id in world.enemies) {
    const e = world.enemies[id];
    if (e === undefined) continue;
    const d = dist(e.pos, p);
    if (d <= bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

/**
 * Advance the whole world by one server tick (`dt` seconds of sim time):
 *
 *  1. Every `SPAWN_INTERVAL_TICKS` ticks, deterministically spawn one enemy.
 *  2. Move every enemy toward the nearest player, or the base if none. An enemy
 *     that reaches the base damages it (`baseHp -= 1`) and is removed.
 *  3. Each player auto-damages its nearest in-range enemy; a kill removes the
 *     enemy and raises `score` by 10.
 *
 * Mutates `world` in place. `rand` is injected for deterministic tests. Spawn
 * timing is driven off `world.tick`, never wall-clock time.
 */
export function stepWorld(world: World, dt: number, rand: () => number = Math.random): void {
  // --- Deterministic, tick-based spawning ----------------------------------
  if (world.tick > 0 && world.tick % SPAWN_INTERVAL_TICKS === 0) {
    const id = `e${world.tick}`;
    world.enemies[id] = spawnEnemy(world.tick / SPAWN_INTERVAL_TICKS, rand);
  }

  // --- Enemy movement + base damage ----------------------------------------
  for (const id in world.enemies) {
    const e = world.enemies[id];
    if (e === undefined) continue;
    const target = nearestPlayer(world, e.pos);
    const goal = target !== null ? target.pos : BASE_POS;
    e.pos = stepToward(e.pos, goal, ENEMY_SPEED, dt);
    if (dist(e.pos, BASE_POS) <= BASE_RADIUS) {
      world.baseHp = Math.max(0, world.baseHp - 1);
      delete world.enemies[id];
    }
  }

  // --- Player auto-fire ----------------------------------------------------
  for (const pid in world.players) {
    const pl = world.players[pid];
    if (pl === undefined) continue;
    const targetId = nearestEnemyInRange(world, pl.pos, PLAYER_RANGE);
    if (targetId === null) continue;
    const e = world.enemies[targetId];
    if (e === undefined) continue;
    e.hp -= PLAYER_DAMAGE;
    if (e.hp <= 0) {
      delete world.enemies[targetId];
      world.score += 10;
    }
  }
}

/** Player auto-fire range, exposed for the renderer. */
export const PLAYER_FIRE_RANGE = PLAYER_RANGE;

/** Base hit radius, exposed for the renderer. */
export const BASE_HIT_RADIUS = BASE_RADIUS;
