# Fruit Game

A cute, cozy puzzle game that runs in the browser. 
Inspired by the original Suika Game.

![Game sample](images/game-sample.png)

**Play it here:** https://chengenli9.github.io/fruit-game-alpha/

---

## How to play

1. **Start.** Sign in with email, Google or GitHub to save your scores to the leaderboard, or pick **Play as guest** to just play.
2. **Aim.** Move your mouse left and right over the board. The fruit at the top follows your cursor, and a dotted line shows where it will land.
3. **Drop.** Click to drop the fruit. You can drop one fruit about every 0.7 seconds.
4. **Merge.** When two fruits of the same kind touch, they merge into the next, bigger fruit and you score points. A "+points" pops up where they merged.
5. **Plan ahead.** The **Up Next** window shows the fruit you'll drop next. You only ever drop the four smallest fruits, so bigger ones come from merging.
6. **Don't overflow.** The dashed line near the top is the danger line. If any fruit stays above it for more than 2 seconds, the game is over.

### The fruit chain

Each merge turns two fruits into the next one in the chain. Points are scored for the fruit you create.

| # | Fruit | Points when created |
|---|-------|---------------------|
| 1 | Blueberry | 100 (made by merging two jackfruits) |
| 2 | Cherry | 20 |
| 3 | Grape | 30 |
| 4 | Orange | 40 |
| 5 | Peach | 50 |
| 6 | Cantaloupe | 60 |
| 7 | Watermelon | 70 |
| 8 | Durian | 80 |
| 9 | Jackfruit | 90 |

Two jackfruits merge back into a blueberry, worth 100 points: the best merge in the game.

### Buttons

- **How to Play** opens the picture guide.
- **Restart** clears the board and starts a new game.
- **Play Again** (on the Game Over screen) starts a new game.

Your best score is always saved in your browser. When you're signed in, each finished game is also sent to the online leaderboard (top 5).

---

## Software stack

The game is a static website with no build step. A Supabase backend handles accounts and the leaderboard.

### Front end

| Part | Technology |
|------|------------|
| Language | Plain JavaScript (ES modules, no framework or bundler) |
| Rendering | HTML5 Canvas 2D: the game board and the Up Next window |
| Styling | Hand-written CSS with custom properties; [Fredoka](https://fonts.google.com/specimen/Fredoka) font from Google Fonts |
| Animation | `requestAnimationFrame` game loop; effects respect `prefers-reduced-motion` |
| Physics | Custom circle physics (gravity, collisions, rolling) in `Ball.js` |
| Local storage | `localStorage` for the personal high score |
| Backend client | [`@supabase/supabase-js`](https://github.com/supabase/supabase-js) v2, loaded from the jsDelivr CDN at runtime |

### Back end ([Supabase](https://supabase.com))

| Part | Technology |
|------|------------|
| Auth | Supabase Auth: email and password (with email verification), Google OAuth, GitHub OAuth |
| Database | Postgres tables `profiles`, `games` and `scores`, protected by Row Level Security |
| Database logic | SQL functions and triggers, for example creating a profile on sign-up and checking whether a player name is taken |
| Anti-cheat | Supabase Edge Function `score` (Deno + TypeScript). It times each game on the server and rejects impossible scores before they reach the leaderboard. |

### Hosting

| Part | Technology |
|------|------------|
| Website | GitHub Pages, served straight from the repository |
| API, auth, database | Supabase cloud |

### Project layout

```
index.html          Page layout: board, side panels, popups, sign-in screens
style.css           All styling
index.js            Game loop, fruit types, scoring, game over, UI wiring
Ball.js             A fruit on the board: physics, collisions, merging
Player.js           The fruit you're holding at the top of the board
Queue.js            The upcoming-fruit queue
fruitArt.js         Draws a fruit (body, shine, outline, face)
effects.js          Merge effects: floating "+points", juice splats, ring
supabase.js         Supabase client: sign-in, start/submit game, leaderboard data
auth-overlay.js     Sign-in, verify-email and choose-name screens
account.js          Signed-in player box and sign out
leaderboard.js      Renders the top-5 leaderboard
images/             Fruit face, favicon and How to Play guide
supabase/
  schema.sql        Database tables, security policies, functions and triggers
  functions/score/  Edge Function that validates and saves scores
docs/               Step-by-step guides for setting up the backend features
```

---

