// fruitArt.js
// Draws one cute fruit: soft shading, a round shine, the face, and blush.
// Shared by the falling fruits (Ball), the aimed fruit and "Up Next" (Player).

export const OUTLINE = "#4a3044";       // cocoa, used for every outline
export const reduceMotion =
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const face = new Image();
face.src = "images/face2.png";

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x center x
 * @param {number} y center y
 * @param {number} r radius
 * @param {string} color body color
 * @param {number} angle rotation of the face (the light stays top-left)
 * @param {number} scale draw size multiplier (used by the merge pop)
 */
export function drawFruit(ctx, x, y, r, color, angle = 0, scale = 1) {
  const R = r * scale;
  ctx.save();
  ctx.translate(x, y);

  // body
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();

  // shading and shine, clipped to the body
  ctx.save();
  ctx.clip();
  // crescent of shade on the bottom right
  ctx.beginPath();
  ctx.rect(-R, -R, R * 2, R * 2);
  ctx.arc(-R * 0.14, -R * 0.16, R * 1.02, 0, 2 * Math.PI);
  ctx.fillStyle = "rgba(74, 48, 68, 0.16)";
  ctx.fill("evenodd");
  // soft round shine on the top left
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.beginPath();
  ctx.ellipse(-R * 0.4, -R * 0.48, R * 0.24, R * 0.13, -Math.PI / 5, 0, 2 * Math.PI);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-R * 0.66, -R * 0.2, R * 0.07, 0, 2 * Math.PI);
  ctx.fill();
  ctx.restore();

  // outline
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, 2 * Math.PI);
  ctx.lineWidth = Math.max(2, Math.min(4, R * 0.12));
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();

  // face and blush turn with the fruit
  ctx.rotate(angle);
  if (face.complete && face.naturalWidth) {
    ctx.drawImage(face, -R, -R * 1.2, R * 2, R * 2);
  }
  ctx.fillStyle = "rgba(255, 110, 140, 0.45)";
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * R * 0.36, -R * 0.1, R * 0.1, R * 0.06, 0, 0, 2 * Math.PI);
    ctx.fill();
  }

  ctx.restore();
}
