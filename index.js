import Player from "./Player.js";
import Ball from "./Ball.js";
import Queue from "./Queue.js";
import { configured, startGame, submitScore } from "./supabase.js";
import { refreshLeaderboard } from "./leaderboard.js";
import { initAuthOverlay } from "./auth-overlay.js";
import { initAccount, refreshAccount } from "./account.js";
import { drawEffects, clearEffects, drawCountdown } from "./effects.js";

// gets each canvas and window
const canvas = document.getElementById('game');
const ballWindow = document.getElementById('ball-window');
const ctx1 = canvas.getContext("2d");
const ctx2 = ballWindow.getContext("2d");

// gets each element on the screen
const scoreDisplay = document.getElementById('score');
const finalScoreDisplay = document.getElementById('final-score');
const highScoreDisplay = document.getElementById('high-score');
const popupDisplay = document.getElementById('popup');
const endGamePopupDisplay = document.getElementById('end-game-popup');
const openBtn = document.getElementById('guide-btn');
const closeBtn = document.getElementById('close-popup');
const restartBtn = document.getElementById('restart-btn');
const playAgainBtn = document.getElementById('play-again-btn');

// event listeners for each button
openBtn.addEventListener('click', openPopup);
closeBtn.addEventListener('click', closePopup);
restartBtn.addEventListener('click', resetGameState);
playAgainBtn.addEventListener('click', ()=> {
  closeEndGamePopup();
  resetGameState();  
});

// event listeners for mouse movement and click
canvas.addEventListener("mousemove", handleMouseMove);
canvas.addEventListener("click", handleMouseClick);


//ctx1 dimensions 
const GAME_WIDTH = 600;
const GAME_HEIGHT = 850;

//ctx2 dimensions
const BALL_WINDOW_WIDTH = 200;
const BALL_WINDOW_HEIGHT = 200;

//position of the red line
const LINE_HEIGHT = 100;

// a fruit may touch the red line for LINE_GRACE_TIME (ms) with no warning;
// after that it flashes and a GAME_OVER_TIME (ms) countdown runs before the game ends
export const LINE_GRACE_TIME = 500;
export const GAME_OVER_TIME = 3000;

let ballRadius = 20;
let ballColor;

//player variable 
let player;

//keep track of game score
export const gameState = {
  score: 0, 
  highScore: 0,
  gameOver: false
}

const savedHighScore = localStorage.getItem('highScore');


let initPlayerX = GAME_WIDTH / 2;
let initPlayerY = ballRadius * 2;


const ballQueue = new Queue();
const MAX_QUEUE_SIZE = 10;

const balls = []; //Array of different balls

export const ballType = {
  blueberry: {
    color: "#4a5fc1",
    radius: 15,
    points: 100
  },
  cherry: {
    color: "#e8505b",
    radius: 20,
    points: 20
  },
  grape: {
    color: "#9b5fc0",
    radius: 30,
    points: 30,
  },
  orange: {
    color: "#f5a145",
    radius: 50,
    points: 40,
  },
  peach: {
    color: "#ffb3c1",
    radius: 70,
    points: 50
  },
  cantaloupe: {
    color: "#b5e06b",
    radius: 90,
    points: 60
  },
  watermelon: {
    color: "#5fb36a",
    radius: 110,
    points: 70
  },
  durian: {
    color: "#ffd84d",
    radius: 150,
    points: 80
  },
  jackfruit: {
    color: "#fff1b8",
    radius: 200,
    points: 90
  }
}


const coolDownTime = 700; //for click delay
let lastClickTime = 0; //for click delay



function openPopup() {
  popupDisplay.classList.add("open-popup");
}

function closePopup() {
  popupDisplay.classList.remove("open-popup");
}

function openEndGamePopup() {
  endGamePopupDisplay.classList.add("open-popup");
}

function closeEndGamePopup() {
  endGamePopupDisplay.classList.remove("open-popup");
}

// the board's cozy wallpaper and the danger line, drawn once and reused every frame
const boardBackground = document.createElement("canvas");
boardBackground.width = GAME_WIDTH;
boardBackground.height = GAME_HEIGHT;
(function paintBoardBackground() {
  const b = boardBackground.getContext("2d");
  b.fillStyle = "#fff6e6"; // cream
  b.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

  // soft wallpaper stripes
  b.fillStyle = "#fdecd9";
  for (let x = 0; x < GAME_WIDTH; x += 48) b.fillRect(x, 0, 24, GAME_HEIGHT);

  // tiny pixel dots, offset every other row
  b.fillStyle = "rgba(255, 158, 170, 0.35)";
  for (let y = 24, row = 0; y < GAME_HEIGHT; y += 48, row++) {
    for (let x = row % 2 ? 34 : 10; x < GAME_WIDTH; x += 48) b.fillRect(x, y, 4, 4);
  }

  // danger zone: a faint pink tint above a dashed line
  b.fillStyle = "rgba(232, 80, 91, 0.08)";
  b.fillRect(0, 0, GAME_WIDTH, LINE_HEIGHT);
  b.setLineDash([12, 8]);
  b.lineWidth = 3;
  b.strokeStyle = "rgba(232, 80, 91, 0.75)";
  b.beginPath();
  b.moveTo(0, LINE_HEIGHT);
  b.lineTo(GAME_WIDTH, LINE_HEIGHT);
  b.stroke();
})();

// draws the game canvas
function drawCanvas() {
  if (canvas.width !== GAME_WIDTH) canvas.width = GAME_WIDTH;
  if (canvas.height !== GAME_HEIGHT) canvas.height = GAME_HEIGHT;
  ctx1.drawImage(boardBackground, 0, 0);
}

// dotted line showing where the fruit will fall
function drawDropGuide() {
  ctx1.save();
  ctx1.setLineDash([2, 10]);
  ctx1.lineCap = "round";
  ctx1.lineWidth = 3;
  ctx1.strokeStyle = "rgba(74, 48, 68, 0.22)";
  ctx1.beginPath();
  ctx1.moveTo(player.centerX, player.centerY + player.radius + 8);
  ctx1.lineTo(player.centerX, GAME_HEIGHT);
  ctx1.stroke();
  ctx1.restore();
}

// updates the score 
export function updateScoreDisplay() {
  scoreDisplay.innerHTML = `${gameState.score}`;
  finalScoreDisplay.innerHTML = `Score: ${gameState.score}`;
  updateHighScore()
}

// updates the new high score
function updateHighScore() {
  const currentHighScore = localStorage.getItem('highScore');
  if (gameState.score > currentHighScore) {
    gameState.highScore = gameState.score; 
    localStorage.setItem('highScore', gameState.highScore); 
  } else {
    gameState.highScore = currentHighScore; 
  }
  highScoreDisplay.innerHTML = `${gameState.highScore}`; 
}

// loads the high score
function loadHighScore() {
  const savedHighScore = localStorage.getItem('highScore');
  if (savedHighScore) {
    gameState.highScore = parseInt(savedHighScore);
    highScoreDisplay.innerHTML = `${gameState.highScore}`; 
  } else {
    gameState.highScore = 0;
    highScoreDisplay.innerHTML = '0';
  }
}

// shows the next ball in the queue
function updateBallWindow() {
  ballWindow.width = BALL_WINDOW_WIDTH;
  ballWindow.height = BALL_WINDOW_HEIGHT;

  //ctx2.fillRect(0, 0, ballWindow.width, ballWindow.height);

  if (ballQueue.size() > 1) {
    // Access the second ball in the queue
    const nextBall = ballQueue.getItem(1); // New helper function in Queue
    
    let displayBall = new Player(ctx2, ballWindow.width / 2, ballWindow.height / 2, nextBall.radius, nextBall.color);

    displayBall.draw();

  }
}

// create the player 
function createPlayer() {
  const currentBall = ballQueue.peek();
  
  player = new Player(ctx1, initPlayerX, initPlayerY, currentBall.radius, currentBall.color);
}

// fills up the queue with new balls
function initQueue() {
  while (ballQueue.size() < MAX_QUEUE_SIZE) {
    const newBall = createBall();
    ballQueue.enqueue(newBall);
  }

  createPlayer();
}

/**
 * creates the ball based on the first 4 types
 * @returns a new ball 
 */
function createBall() {
  let randomBallType = Math.floor(Math.random() * 4); // random number

  switch(randomBallType) {
    case 0:
      ballRadius = ballType.blueberry.radius;
      ballColor = ballType.blueberry.color;
      break;
    case 1:
      ballRadius = ballType.cherry.radius;
      ballColor = ballType.cherry.color;
      break;
    case 2: 
      ballRadius = ballType.grape.radius;
      ballColor = ballType.grape.color;
      break;
    case 3:
      ballRadius = ballType.orange.radius;
      ballColor = ballType.orange.color;
      break;
    default:
      break;
  }

  return new Ball(ctx1, initPlayerX, initPlayerY, ballRadius, ballColor, balls);
}

//move the player around with cursor
function handleMouseMove(event) {
  const rect = canvas.getBoundingClientRect();
  const mouseX = event.clientX - rect.left;


  player.centerX = Math.max(player.radius, Math.min(mouseX, canvas.width - player.radius));

  //update the default x position to current mouse position
  initPlayerX = player.centerX;

  console.log(gameState.gameOver);
}

//click to drop ball
function handleMouseClick() {
  if (gameState.gameOver) return; // no drops behind the Game Over popup

  const currentTime = Date.now();
  //add delay between each click
  if (currentTime - lastClickTime >= coolDownTime) {
    
    //take the ball infront of the queue
    const currentBall = ballQueue.peek();

    //copy the currentBall into a new ball to be drawn
    const newBall = new Ball(ctx1, player.centerX, player.centerY, currentBall.radius, currentBall.color, balls);

    //add a new ball to the array
    balls.push(newBall);

    //erase the ball already dropped
    ballQueue.dequeue();

    //fill the queue back up
    initQueue();

    lastClickTime = currentTime;

  }
  
}

/**
 * Checks if game is over
 * @param {Ball} ball 
 * @returns boolean
 */
function checkIfGameOver(ball) {
  if (ball.hasCrossedLine(LINE_HEIGHT)) {
    if (!ball.crossedLineTime) {
      ball.crossedLineTime = Date.now();
    } else if (Date.now() - ball.crossedLineTime > LINE_GRACE_TIME + GAME_OVER_TIME) {  
      return true;  
    }  
  } else {  
    ball.crossedLineTime = null;  
  }  
  return false;  
}

// shows "3, 2, 1" in the top section for the fruit that has been touching the red line the longest
function drawDangerCountdown() {
  let urgent = null;
  for (const ball of balls) {
    if (ball.crossedLineTime && (!urgent || ball.crossedLineTime < urgent.crossedLineTime)) {
      urgent = ball;
    }
  }
  if (!urgent) return;

  const countdownElapsed = Date.now() - urgent.crossedLineTime - LINE_GRACE_TIME;
  if (countdownElapsed < 0) return; // still in the one-second grace period

  const remaining = Math.max(0, GAME_OVER_TIME - countdownElapsed);
  drawCountdown(ctx1, GAME_WIDTH / 2, LINE_HEIGHT / 2, remaining); // middle of the top section
}

// clears canvas and restarts the gameState
function resetGameState() {
  gameState.gameOver = false;
  gameState.score = 0;
  updateScoreDisplay();

  balls.length = 0;
  clearEffects();

  ctx1.clearRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
  ctx2.clearRect(0, 0, BALL_WINDOW_WIDTH, BALL_WINDOW_HEIGHT);

  updateHighScore();

  startGame(); // server-timed game for signed-in players
}

// submits the score once per game, then refreshes the leaderboard
async function onGameOver() {
  const result = await submitScore(gameState.score);
  if (result?.error) console.warn("Score not saved", result.error);
  refreshLeaderboard();
}

/**
 * @function
 * creates an animation loop 
 */
function animate() {
  window.requestAnimationFrame(animate);

  ctx1.clearRect(0, 0, canvas.width, canvas.height); 
  drawCanvas(); 

  ctx2.clearRect(0, 0, ballWindow.width, ballWindow.height);
  updateBallWindow();

  // if game is not over
  if (!gameState.gameOver) {
    // draw the aim guide and the player
    drawDropGuide();
    player.draw();

    for (let ball of balls) {
      ball.draw(); // draws new ball
      ball.update();

      if (!gameState.gameOver && checkIfGameOver(ball)) {
        gameState.gameOver = true;
        openEndGamePopup();
        onGameOver();
        break;
      }
      
    }

    drawEffects(ctx1); // merge "+points" and splats, on top of the fruits

    if (!gameState.gameOver) drawDangerCountdown();
  }

  ctx2.clearRect(0, 0, ballWindow.width, ballWindow.height);
  updateBallWindow();
}

// main function 
function main() {
  loadHighScore(); // load the high score on the screen
  initQueue(); // generate a new ball queue
  drawCanvas(); // draw the game board
  animate(); // animate the game
  refreshLeaderboard(); // fill the Top 5 box
  // runs every time the sign-in overlay is finished with
  initAuthOverlay(() => {
    // the game clock starts now, unless a game is already being played
    if (gameState.score === 0 && balls.length === 0) {
      startGame();
    }
    
    refreshLeaderboard(); // highlight the player's own row after sign in
    
    if (configured) {
      refreshAccount(); // show a newly chosen name
    }
  });
  if (configured) {
    initAccount(); // "Signed in as … / Sign out" line
  }
}
main();

