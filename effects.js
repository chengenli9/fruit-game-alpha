// effects.js
// Merge effects: the score floats up from where two fruits merged,
// with a small ring and a burst of round juice splats.
import { OUTLINE, reduceMotion } from "./fruitArt.js";

const FONT = "'Fredoka', 'Trebuchet MS', sans-serif";
const CREAM = "#fffaf2";
const GRAVITY = 0.0006;                 // px per ms², for the splats

const effects = [];

// Ask the browser for the font now, so the first "+points" doesn't use the fallback.
document.fonts?.load(`700 30px 'Fredoka'`).catch(() => {});

const easeOutCubic = (t) => 1 - (1 - t) ** 3;

/**
 * Starts the merge effect at (x, y).
 * @param {number} points points earned by this merge
 * @param {string} color color of the new fruit
 * @param {number} radius radius of the new fruit
 */
export function spawnMergeEffect(x, y, points, color, radius) {
  const born = performance.now();
  effects.push({ kind: "score", x, y, text: `+${points}`, color, points, born, life: 1100 });
  if (reduceMotion) return;

  effects.push({ kind: "ring", x, y, r: radius, color, born, life: 340 });

  const count = 12;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
    const speed = 0.12 + Math.random() * 0.14;           // px per ms
    effects.push({
      kind: "splat",
      x: x + Math.cos(angle) * radius * 0.7,
      y: y + Math.sin(angle) * radius * 0.7,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.08,                // a little upward kick
      size: 10 + Math.random() * 8,                      // 10 to 18 px across
      color: i % 3 === 0 ? CREAM : color,
      born,
      life: 450 + Math.random() * 250,
    });
  }
}

export function clearEffects() {
  effects.length = 0;
}

// Draws every live effect and drops finished ones. Call once per frame, after the fruits.
export function drawEffects(ctx) {
  const now = performance.now();
  for (let i = effects.length - 1; i >= 0; i--) {
    if (now - effects[i].born >= effects[i].life) effects.splice(i, 1);
  }

  for (const e of effects) {             // splats and rings under the text
    const ms = now - e.born;
    const t = ms / e.life;
    if (e.kind === "splat") drawSplat(ctx, e, ms, t);
    else if (e.kind === "ring") drawRing(ctx, e, t);
  }
  for (const e of effects) {
    if (e.kind === "score") drawScore(ctx, e, now - e.born, (now - e.born) / e.life);
  }
}

function drawSplat(ctx, e, ms, t) {
  const vy = e.vy + GRAVITY * ms;                      // current fall speed
  const x = e.x + e.vx * ms;
  const y = e.y + e.vy * ms + 0.5 * GRAVITY * ms * ms;
  const r = Math.max(2, (e.size / 2) * (1 - t * 0.45));
  // droplets stretch a little along their path while they're fast
  const speed = Math.hypot(e.vx, vy);
  const stretch = 1 + Math.min(0.6, speed * 2) * (1 - t);

  ctx.save();
  ctx.globalAlpha = 1 - t * t;
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(vy, e.vx));
  ctx.beginPath();
  ctx.ellipse(0, 0, r * stretch, r, 0, 0, Math.PI * 2);
  ctx.fillStyle = e.color;
  ctx.fill();
  ctx.lineWidth = 2;                                  // cocoa edge keeps light splats visible
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.restore();
}

function drawRing(ctx, e, t) {
  ctx.save();
  ctx.globalAlpha = 1 - t;
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.r * (0.9 + 0.5 * easeOutCubic(t)), 0, Math.PI * 2);
  ctx.lineWidth = 6 * (1 - t) + 1;
  ctx.strokeStyle = e.color;
  ctx.stroke();
  ctx.restore();
}

function drawScore(ctx, e, ms, t) {
  const rise = easeOutCubic(t) * (reduceMotion ? 30 : 70);
  // quick pop to 115%, then settle at 100%
  const pop = ms < 160 ? 0.7 + (ms / 160) * 0.45 : Math.max(1, 1.15 - (ms - 160) / 700);
  const alpha = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
  const size = Math.round(24 + Math.min(12, e.points / 8));   // bigger merges, bigger number

  ctx.save();
  ctx.globalAlpha = Math.max(0, alpha);
  ctx.translate(e.x, e.y - rise);
  ctx.scale(pop, pop);
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  // hard drop shadow
  ctx.lineWidth = 8;
  ctx.strokeStyle = OUTLINE;
  ctx.strokeText(e.text, 0, 3);
  // cocoa outline, fruit-colored inner outline, cream fill: readable on any fruit
  ctx.strokeText(e.text, 0, 0);
  ctx.lineWidth = 4;
  ctx.strokeStyle = e.color;
  ctx.strokeText(e.text, 0, 0);
  ctx.fillStyle = CREAM;
  ctx.fillText(e.text, 0, 0);
  ctx.restore();
}

const DANGER_RED = "#e8505b";

/**
 * Draws the game-over countdown ("3", "2", "1") centered at (x, y).
 * Each number pops in when it changes.
 * @param {number} remaining milliseconds left before the game ends
 */
export function drawCountdown(ctx, x, y, remaining) {
  const seconds = Math.max(1, Math.ceil(remaining / 1000));
  const intoSecond = 1000 - (remaining - (seconds - 1) * 1000); // ms since this number appeared
  const pop = reduceMotion ? 1 : intoSecond < 150 ? 1.4 - (intoSecond / 150) * 0.4 : 1;
  const text = `${seconds}`;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(pop, pop);
  ctx.font = `700 48px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  // same style as the "+points": hard shadow, cocoa outline, colored inner outline, cream fill
  ctx.lineWidth = 10;
  ctx.strokeStyle = OUTLINE;
  ctx.strokeText(text, 0, 4);
  ctx.strokeText(text, 0, 0);
  ctx.lineWidth = 5;
  ctx.strokeStyle = DANGER_RED;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = CREAM;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}
