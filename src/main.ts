/**
 * Co-op starter client.
 *
 * Connects to a Plot room, predicts this player's own movement, interpolates
 * every other player and every enemy, and renders the authoritative world the
 * server snapshots each tick. The client sends only WASD movement intents; the
 * server owns enemies, damage and the shared base.
 */
import { Plot, type Room } from '@plot/client';
import handler, { type State } from './handler';
import { ARENA, BASE_HIT_RADIUS, type Vec2 } from './logic';

/** App key from Plot (https://plot.ws), or empty for a local server. */
const APP_KEY = import.meta.env.VITE_PLOT_APP_KEY ?? '';
/** Optional local Plot API URL (e.g. http://localhost:8787). */
const API_URL = import.meta.env.VITE_PLOT_API_URL as string | undefined;
/** Shared room code — open two tabs with the same code to play together. */
const ROOM_CODE = 'COOP1';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ctx = canvas.getContext('2d');
if (ctx === null) throw new Error('2d canvas context unavailable');
const g = ctx;

let cssW = window.innerWidth;
let cssH = window.innerHeight;
function resize(): void {
  cssW = window.innerWidth;
  cssH = window.innerHeight;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(cssW * dpr);
  canvas.height = Math.floor(cssH * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resize();
window.addEventListener('resize', resize);

// --- Input ----------------------------------------------------------------
const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'a' || k === 's' || k === 'd') keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

// --- Connection -----------------------------------------------------------
const playerId = crypto.randomUUID();
let room: Room | null = null;
let frame: Record<string, unknown> = {};
let lastMove = performance.now();

/** Read a vec2 from the interpolated frame map, falling back to a snapshot. */
function readVec2(path: string, fallback: Vec2): Vec2 {
  const v = frame[path];
  if (v !== null && typeof v === 'object') {
    const o = v as { x?: unknown; y?: unknown };
    if (typeof o.x === 'number' && typeof o.y === 'number') return { x: o.x, y: o.y };
  }
  return fallback;
}

async function connect(): Promise<void> {
  const plot = new Plot({ appKey: APP_KEY, playerId, apiUrl: API_URL });
  const r = await plot.join({ mode: 'code', roomCode: ROOM_CODE });
  room = r;

  r.attachHandler(handler);
  r.predict({ path: `players.${playerId}.pos`, type: 'vec2', correctionMs: 120 });
  r.interpolate({ path: 'players.*.pos', type: 'vec2', renderDelay: 100 });
  r.interpolate({ path: 'enemies.*.pos', type: 'vec2', renderDelay: 100 });

  r.on('frame', ({ interpolated }) => {
    frame = interpolated;
  });

  r.startFrameLoop(16);
  lastMove = performance.now();
}

// --- Render loop ----------------------------------------------------------
function loop(): void {
  requestAnimationFrame(loop);
  const r = room;
  if (r === null) {
    drawCenteredText('Connecting…', '#9aa7b8', 20);
    return;
  }

  const now = performance.now();

  // Sample WASD → movement vector and send it to the server.
  let dx = 0;
  let dy = 0;
  if (keys.has('a')) dx -= 1;
  if (keys.has('d')) dx += 1;
  if (keys.has('w')) dy -= 1;
  if (keys.has('s')) dy += 1;
  const dt = Math.min(0.05, (now - lastMove) / 1000);
  lastMove = now;
  if (dx !== 0 || dy !== 0) {
    r.predict({ path: `players.${playerId}.pos`, type: 'vec2', correctionMs: 120 });
    r.sendPredicted({ kind: 'move', dx, dy, dt });
  }

  draw(r);
}

function draw(r: Room): void {
  const state = r.currentState as State | undefined;
  g.fillStyle = '#0b0f17';
  g.fillRect(0, 0, cssW, cssH);
  if (state === undefined) {
    drawCenteredText('Waiting for world…', '#9aa7b8', 20);
    return;
  }

  // World → screen: fit the [-ARENA, ARENA] square into the smaller axis.
  const margin = 16;
  const size = Math.max(1, Math.min(cssW, cssH) - margin * 2);
  const scale = size / (ARENA * 2);
  const ox = cssW / 2;
  const oy = cssH / 2;
  const sx = (x: number): number => ox + x * scale;
  const sy = (y: number): number => oy + y * scale;

  // Arena border.
  g.strokeStyle = '#1d2738';
  g.lineWidth = 2;
  g.strokeRect(sx(-ARENA), sy(-ARENA), ARENA * 2 * scale, ARENA * 2 * scale);

  // Base at center.
  g.beginPath();
  g.arc(sx(0), sy(0), Math.max(8, BASE_HIT_RADIUS * scale), 0, Math.PI * 2);
  g.fillStyle = state.baseHp > 0 ? '#3b82f6' : '#374151';
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = '#93c5fd';
  g.stroke();

  // Enemies (red), interpolated.
  for (const id in state.enemies) {
    const e = state.enemies[id];
    if (e === undefined) continue;
    const pos = readVec2(`enemies.${id}.pos`, e.pos);
    g.beginPath();
    g.arc(sx(pos.x), sy(pos.y), Math.max(4, 9 * scale), 0, Math.PI * 2);
    g.fillStyle = '#ef4444';
    g.fill();
    g.strokeStyle = '#fca5a5';
    g.stroke();
  }

  // Players (green), interpolated; own position from corrected prediction.
  for (const pid in state.players) {
    const pl = state.players[pid];
    if (pl === undefined) continue;
    let pos: Vec2;
    if (pid === playerId) {
      const corrected = r.correctedState[`players.${pid}.pos`] as Vec2 | undefined;
      pos = corrected ?? pl.pos;
    } else {
      pos = readVec2(`players.${pid}.pos`, pl.pos);
    }
    g.beginPath();
    g.arc(sx(pos.x), sy(pos.y), Math.max(5, 12 * scale), 0, Math.PI * 2);
    g.fillStyle = pid === playerId ? '#22c55e' : '#86efac';
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = '#bbf7d0';
    g.stroke();
  }

  drawHud(state);
}

function drawHud(state: State): void {
  g.font = '14px system-ui, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillStyle = '#e5e7eb';
  g.fillText(`Score ${state.score}`, 14, 12);
  g.fillText(`Room ${ROOM_CODE}`, 14, 32);

  // Base HP bar.
  const barW = 180;
  const barH = 12;
  const bx = 14;
  const by = 56;
  g.fillStyle = '#1f2937';
  g.fillRect(bx, by, barW, barH);
  g.fillStyle = state.baseHp > 30 ? '#22c55e' : '#ef4444';
  g.fillRect(bx, by, (Math.max(0, state.baseHp) / 100) * barW, barH);
  g.strokeStyle = '#374151';
  g.lineWidth = 1;
  g.strokeRect(bx, by, barW, barH);
  g.fillStyle = '#e5e7eb';
  g.fillText(`Base ${Math.max(0, Math.round(state.baseHp))}`, bx + barW + 8, by - 1);
}

function drawCenteredText(text: string, color: string, px: number): void {
  g.fillStyle = '#0b0f17';
  g.fillRect(0, 0, cssW, cssH);
  g.font = `${px}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(text, cssW / 2, cssH / 2);
}

void connect();
requestAnimationFrame(loop);
