import { ballType } from "./index.js";
import { gameState } from "./index.js";
import { updateScoreDisplay } from "./index.js";
import { GAME_OVER_TIME, LINE_GRACE_TIME } from "./index.js";
import { drawFruit, reduceMotion } from "./fruitArt.js";
import { spawnMergeEffect } from "./effects.js";

/**
 * @Class
 * Ball class used to create each ball with physics
 * 
 */
export default class Ball {
  /**
   * 
   * @param {Canvas} ctx which canvas to reference
   * @param {float} centerX x position on ctx
   * @param {float} centerY y position on ctx
   * @param {float} radius radius of each ball
   * @param {int} color color of each ball
   * @param {Array} balls which array of balls to reference
   */
  constructor(ctx, centerX, centerY, radius, color, balls) {
    this.ctx = ctx;
    this.canvas = ctx.canvas;
    this.centerX = centerX;
    this.centerY = centerY;
    this.radius = radius;

    this.balls = balls;
    this.color = color;
    this.rotationAngle = 0; // used for ball rotation

    this.hasLanded = false; // check if ball has landed on ground or another ball
    this.crossedLineTime = null; // checks how long a ball is touching the red line

    this.gravity = 0.2; // for ball drop physics
    this.friction = 0.98; // used for ball sliding 

    //each ball's velocity vector 
    this.velocity = {
      x: 0,
      y: 5,
    }

    // set for fruits made by a merge, so they pop in (drawing only, not physics)
    this.bornAt = null;


  }

  //method to draw the ball
  draw() {
    this.ctx.save();
    this.ctx.globalAlpha = this.dangerAlpha();
    drawFruit(this.ctx, this.centerX, this.centerY, this.radius, this.color,
              this.rotationAngle, this.popScale());
    this.ctx.restore();
  }

  // while touching the red line, the fruit blinks between solid and see-through,
  // blinking faster as the game-over countdown runs out
  dangerAlpha() {
    if (!this.crossedLineTime) return 1;
    const elapsed = Date.now() - this.crossedLineTime - LINE_GRACE_TIME;
    if (elapsed < 0) return 1; // no warning during the grace period
    if (reduceMotion) return 0.5; // steady see-through instead of blinking
    const t = Math.min(1, elapsed / GAME_OVER_TIME);
    const period = 500 - 340 * t; // 500ms per blink down to 160ms
    const wave = (Math.cos((elapsed / period) * Math.PI * 2) + 1) / 2; // 1 → 0 → 1
    return 0.25 + 0.75 * wave;
  }

  // grows from 50% to 100% with a little overshoot just after a merge
  popScale() {
    if (this.bornAt === null || reduceMotion) return 1;
    const t = (performance.now() - this.bornAt) / 240;
    if (t >= 1) { this.bornAt = null; return 1; }
    const c = 1.70158; // ease-out-back
    const e = 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
    return 0.5 + 0.5 * e;
  }

  //method updates the ball's position and checks for collisions 
  update() {
    //add gravity to the vertical velocity
    this.velocity.y += this.gravity;

    //make sure ball can move horizontally
    this.centerX += this.velocity.x;

    this.rotationAngle += (this.velocity.x / this.radius);

    //check for collisions
    this.checkGroundCollision();
    this.checkWallCollision();
    this.checkBallCollision();
  }

  // method checks if ball is touching the bottom of the canvas
  checkGroundCollision() {
    if (this.centerY + this.radius >= this.canvas.height) {
      this.centerY = this.canvas.height - this.radius;
      this.velocity.x *= this.friction;
      this.velocity.y *= -0.1;
      //console.log(this.velocity.y);
      if(!this.hasLanded) {
        console.log("has landed");
        this.hasLanded = true;
      }
    } 
    //keep falling 
    this.centerY += this.velocity.y;
  }

  // method checks if ball is touching either walls of the canvas
  checkWallCollision() {
    //logic for left wall
    if (this.centerX - this.radius <= 0) {
      // Ensure the ball doesn't go past the left wall
      // Move the ball inside the canvas
      this.centerX = this.radius;  

      // Move to the right after hitting the left wall
      this.velocity.x = Math.abs(this.velocity.x);  
    }

    //logic for right wall
    if (this.centerX + this.radius >= this.canvas.width) {
      //Ensure the ball doesn't go past the right wall
      //Move the ball inside the canvas
      this.centerX = this.canvas.width - this.radius;

      // Move to the left after hitting the right wall
      this.velocity.x = -Math.abs(this.velocity.x);  
    }
  }

  /**
   * @method
   * collision with other balls
   * source: https://myninja.ai/
   */
  checkBallCollision() {
    // set of unique balls
    const ballsToRemove = new Set(); 

    // interates through each ball on screen
    for (let ball of [...this.balls]) {  
      if (ball !== this) {  
       const dx = this.centerX - ball.centerX;  
       const dy = this.centerY - ball.centerY;  
       const distance = Math.sqrt(dx * dx + dy * dy);  
      
       // Check if the distance is less than the sum of the radii (collision)  
        if (distance < this.radius + ball.radius) {  

          if(!this.hasLanded) {
            console.log("has landed");
            this.hasLanded = true;
          }

          //if this ball collides with a ball of the same type
          if (this.color === ball.color) {  
            // Find the midpoint between the two balls  
            const mpX = (this.centerX + ball.centerX) / 2;  
            const mpY = (this.centerY + ball.centerY) / 2;  

            // Check if the balls are not already scheduled for removal  
            if (!ballsToRemove.has(this) && !ballsToRemove.has(ball)) {  
              // Mark the balls for removal  
              ballsToRemove.add(this);  
              ballsToRemove.add(ball);  

          
              // add a delay between each splice
              setTimeout(() => {  
                // Spawn a new ball at the midpoint  
                  this.addNextBall(mpX, mpY);  
              }, 100);  
            }  
          }  

          // Normalize the direction of the collision  
          const angle = Math.atan2(dy, dx);  
          const normalX = dx / distance;  
          const normalY = dy / distance;  
          const tangentX = -normalY;  
          const tangentY = normalX;  
        
          // Project velocities onto the tangent and normal vectors  
          const v1n = this.velocity.x * normalX + this.velocity.y * normalY;  
          const v1t = this.velocity.x * tangentX + this.velocity.y * tangentY;  
          const v2n = ball.velocity.x * normalX + ball.velocity.y * normalY;  
          const v2t = ball.velocity.x * tangentX + ball.velocity.y * tangentY;  
        
          // Calculate the new normal velocities after collision  
          const restitution = 0.5; //adjust to change the bounciness
          const massRatio = (ball.radius ** 3) / ((this.radius ** 3) + (ball.radius ** 3));  
          const v1nAfter = (v1n * (1 - massRatio) + 2 * massRatio * v2n) / (1 + massRatio);  
          const v2nAfter = (v2n * (1 - massRatio) + 2 * massRatio * v1n) / (1 + massRatio);  

          const v1nFinal = v1nAfter * restitution;  
          const v2nFinal = v2nAfter * restitution;  
        
          // Convert the new normal velocities back to Cartesian coordinates  
          this.velocity.x = v1nFinal * normalX + v1t * tangentX;  
          this.velocity.y = v1nFinal * normalY + v1t * tangentY;  
          ball.velocity.x = v2nFinal * normalX + v2t * tangentX;  
          ball.velocity.y = v2nFinal * normalY + v2t * tangentY;  
        
          // Ensure balls are not sticking together  
          const overlap = this.radius + ball.radius - distance;  
          this.centerX += normalX * overlap / 2;  
          this.centerY += normalY * overlap / 2;  
        
          ball.centerX -= normalX * overlap / 2;  
          ball.centerY -= normalY * overlap / 2;  
        }  
      }  
    }


    // removes the balls from canvas
    for (let ball of ballsToRemove) {  
      const index = this.balls.indexOf(ball);  
      if (index > -1) {  
        this.balls.splice(index, 1);  
      }  
    }  
  }

  /**
   * draws a new ball in between two balls of the same type
   * @param {int} mpX 
   * @param {int} mpY 
   */
  addNextBall(mpX, mpY) {
    const ballTypes = Object.keys(ballType);
    const currentIndex = ballTypes.findIndex(type => ballType[type].color === this.color);

    //Determine the next type
    const nextIndex = (currentIndex + 1) % ballTypes.length;
    const nextType = ballTypes[nextIndex];

    const nextBall = ballType[nextType];
    //create the new ball
    const newBall = new Ball(this.ctx, mpX, mpY, nextBall.radius, nextBall.color, this.balls);

    newBall.bornAt = performance.now();

    //adds the newBall to the balls array
    this.balls.push(newBall);

    // "+points" floats up from where the fruits merged
    spawnMergeEffect(mpX, mpY, nextBall.points, nextBall.color, nextBall.radius);

    //increase the score based on the type's points
    gameState.score += nextBall.points;

    updateScoreDisplay();

    // for debugging
    // console.log(`score: ${gameState.score}` );
    // console.log(`points: ${nextBall.points}`)
  }

  //checks if the ball has landed and is crossing a vertical point
  hasCrossedLine(borderHeight) {
    return this.hasLanded && this.centerY - this.radius <= borderHeight;
  }

  
}