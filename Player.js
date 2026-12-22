import { drawFruit, reduceMotion } from "./fruitArt.js";

/**
 * @class
 * The ball that the player controls to decide where the balls drop
 * 
 */
export default class Player {
  /**
   * 
   * @param {Canvas} ctx 
   * @param {float} centerX 
   * @param {float} centerY 
   * @param {float} radius 
   * @param {int} color 
   */
  constructor(ctx, centerX, centerY, radius, color) {
    this.ctx = ctx;
    this.centerX = centerX;
    this.centerY = centerY;
    this.radius = radius;
    this.color = color;
  }

  draw() {
    // gentle bob while waiting; only the drawing moves, not the drop position
    const bob = reduceMotion ? 0 : Math.sin(performance.now() / 400) * 2;
    drawFruit(this.ctx, this.centerX, this.centerY + bob, this.radius, this.color);
  }
}
