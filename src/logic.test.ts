import { describe, expect, it } from 'vitest';
import { ARENA, dist, stepPlayer, stepToward, stepWorld, type World } from './logic';

/** A rand stub that always returns the same value (deterministic spawns). */
const constRand = (v: number) => () => v;

/** Build a minimal world for stepWorld tests. */
function makeWorld(over: Partial<World> = {}): World {
  return { players: {}, enemies: {}, baseHp: 100, tick: 0, score: 0, ...over };
}

describe('stepPlayer', () => {
  it('clamps movement to ±ARENA', () => {
    const far = stepPlayer({ x: ARENA - 1, y: 0 }, 1, 0, 100);
    expect(far.x).toBe(ARENA);
    const farNeg = stepPlayer({ x: -ARENA + 1, y: -ARENA + 1 }, -1, -1, 100);
    expect(farNeg.x).toBe(-ARENA);
    expect(farNeg.y).toBe(-ARENA);
  });

  it('moves in the requested direction within bounds', () => {
    const p = stepPlayer({ x: 0, y: 0 }, 1, 0, 0.1); // speed 200 → 20 units
    expect(p.x).toBeCloseTo(20, 5);
    expect(p.y).toBeCloseTo(0, 5);
  });
});

describe('stepToward', () => {
  it('moves toward the target without overshooting', () => {
    const a = stepToward({ x: 0, y: 0 }, { x: 100, y: 0 }, 50, 0.1); // 5 units
    expect(a.x).toBeCloseTo(5, 5);
    expect(dist(a, { x: 100, y: 0 })).toBeLessThan(100);

    const snap = stepToward({ x: 0, y: 0 }, { x: 3, y: 4 }, 1000, 1); // step >> dist
    expect(snap).toEqual({ x: 3, y: 4 });
  });
});

describe('stepWorld', () => {
  it('a player adjacent to an enemy kills it and raises the score', () => {
    const w = makeWorld({
      // Far from the base so base logic doesn't remove the enemy first.
      players: { p1: { pos: { x: 500, y: 0 }, hp: 100 } },
      enemies: { e1: { pos: { x: 505, y: 0 }, hp: 10 } },
      tick: 1, // not a spawn tick → no extra enemies
    });

    // Tick: 5 damage, enemy survives (10 → 5), no score yet.
    stepWorld(w, 0.05, constRand(0.5));
    expect(w.enemies.e1?.hp).toBe(5);
    expect(w.score).toBe(0);

    // Tick: 5 more damage → dead, removed, score += 10.
    w.tick = 2;
    stepWorld(w, 0.05, constRand(0.5));
    expect(w.enemies.e1).toBeUndefined();
    expect(w.score).toBe(10);
  });

  it('an enemy reaching the base reduces baseHp and is removed', () => {
    const w = makeWorld({
      enemies: { e1: { pos: { x: 0, y: 0 }, hp: 50 } },
      tick: 1,
    });

    stepWorld(w, 0.05, constRand(0.5));
    expect(w.baseHp).toBe(99);
    expect(w.enemies.e1).toBeUndefined();
  });
});
