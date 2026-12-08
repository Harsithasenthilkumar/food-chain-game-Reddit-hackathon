# Food Chain (Devvit Web)

A daily no-refill match-3 for Reddit. Match animals to charge them, pounce on prey, and clear the whole board.

## Rules in short

- Swipe to swap neighbours, or slide a tile sideways into a gap. Every swipe must make a match of 3.
- Each match gives that animal a ★. Spend a ★ to pounce: tap the animal, then a paw-marked prey in its reach. Both leave the board.
- Dog hunts cats and birds on top of any column. Cat hunts rats and birds in the bottom row. Rat hunts dogs and birds within 3 steps. Bird hunts rats anywhere. Tapping an animal fades everything outside its reach; tapping a ★ counter says who it hunts.
- The trap counts as any animal. A caged animal can't pounce or be hunted; moving it in a match frees it.
- Matching 4 or more drops a rope. Tap the rope, then any tile, then any spot: the tile moves there, swapping with whatever is in the way. Each rope works once and leftover ropes don't block a clear.
- Score: tiles × 10, +500 for an empty board, a speed bonus (600 under 0:30, then 60 less for every further 30 seconds, none from 5:00), −150 per hint.

## Setup

1. Install Node 24 (see `.nvmrc`). Node 22 also works.
2. `npm install`
3. `npx devvit login`, then sign in with the Reddit account that will own the app.
4. If the name `food-chain-daily` is already taken, change `name` in `devvit.json` and `package.json`.

## Try it

- **Local, no Reddit needed:** `npm run preview`, then open http://localhost:8787/game.html. Add `?user=alice` to the address to play as a different player. Data is kept in memory and resets when the preview stops.
- **On Reddit:** create a small test subreddit you moderate, then run `npm run playtest r/yoursub`. It builds, uploads and installs the app, then rebuilds on every save.
- **First visit:** a guided practice board starts by itself (a hand shows each move). There are six practice boards; **?** → "Try a practice board" plays the next one. The daily clock is kept by the server, so practising in the middle of a ranked board doesn't pause it (the help card says so).
- **Create a post:** open the subreddit's "…" menu and choose **[Food Chain] New daily post**. Installing the app also creates the first post. After that, a new post appears every day at 00:05 UTC.

## Upload and submit

Don't publish the app during the hackathon. Reddit asks entrants to upload and playtest only.

1. `npm test` runs type checks, lint, unit tests and the build. All of them must pass.
2. `npm run upload` builds and uploads a private version (no review request).
3. `npx devvit install yoursub` puts that version on your test subreddit.
4. For the hackathon entry, link to a public demo post on your test subreddit (fewer than 200 members). Also link to the app listing at developers.reddit.com.

## Boards

- `src/server/pool.ts` holds the daily boards: 30 for each size (8×8, 9×9) and difficulty (easy, medium, hard).
- Each day's board is `pool[day % 30]`, so everyone gets the same board that day.
- Bonus boards are picked at random and are unranked.
- Every board is checked offline. A computer player must be able to clear it. Random swiping must never clear it. The sensible-play clear rate must fall inside the difficulty band (easy ≥15%, medium 6–15%, hard <6%).
- The difficulty bands were measured before the rope became a free move; with it, boards are a little easier (about +1 point of clear rate for a bot that saves ropes). Regenerate if you want the bands exact.
- To add more variety, run `COUNT=60 npm run boards`. It is slow (several hours on 2 cores) and rewrites the pool.

## How it fits together

- `src/shared/engine.ts` holds the game rules. The browser and the server use the same file.
- `src/server/server.ts` handles boards, hints, the timer and scoring:
  - The server replays every move, so an illegal move is rejected.
  - Time is measured from the server's own start time.
  - Only a player's first finish counts on the leaderboard.
- `src/client/game.ts` and `public/game.html` are the game screen. `public/splash.html` is the card shown in the feed.
- `src/client/practice.ts` holds the six practice boards (found by search; each scripted move is legal and the last one clears the board). The on-screen lines are written from the board itself in `practiceSteps`.
- `src/client/sound.ts` makes every sound effect with Web Audio (no sound files). The speaker button mutes it, and the choice is remembered.
- `scripts/` holds board generation (`generate-boards.ts`, `build-pool.ts`) and the local preview.
