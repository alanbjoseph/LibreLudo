# Classic Ludo — Official Game Rules (V1)

This document defines the exact rules implemented by the Ludo game engine across both offline Pass & Play (Phase 1) and authoritative online multiplayer (Phase 3).

---

## 1. Board & Players

- **Board Geometry:** Classic `15 × 15` Ludo grid consisting of:
  - **4 Home Yards** (`6 × 6` corners): Red (top-left), Green (top-right), Yellow (bottom-right), Blue (bottom-left).
  - **52-Square Main Track:** Shared clockwise outer loop (`trackIndex` `0`–`51`).
  - **4 Home Columns:** Private 5-square coloured lanes (`progress` `51`–`55`) leading toward the center.
  - **Center Home:** Final destination triangle (`progress` `56`) for each colour.
- **Players & Turn Order:** `2`–`4` players, moving clockwise (`Red → Green → Yellow → Blue`).
  - **2 Players:** Diagonally opposite corners by default (`Red` & `Yellow`).
  - **3 Players:** `Red`, `Green`, `Yellow`.
  - **4 Players:** `Red`, `Green`, `Yellow`, `Blue`.
- **Tokens:** `4` tokens per player, all starting in their Home Yard (`progress = -1`).

---

## 2. Dice & Token Entry

- **Dice:** Standard six-sided die (`1`–`6`), purely random.
  - Offline (Phase 1): Browser `crypto.getRandomValues` (with `Math.random` fallback).
  - Online (Phase 3): Server-side `crypto.getRandomValues` in Supabase Edge Functions.
- **Token Entry:** A player must roll a **`6`** to move a token out of their Home Yard onto their colour's starting square (`progress = 0`):
  - Red start: main track `0`
  - Green start: main track `13`
  - Yellow start: main track `26`
  - Blue start: main track `39`

---

## 3. Movement & Auto-Move

- Each token tracks relative progress `0..56` once out of the yard:
  - `0..50`: Main track (`(startOffset + progress) % 52`).
  - `51..55`: Player's private coloured home column.
  - `56`: Center Home (finished).
- **No Prior Capture Required:** A player may enter their home column directly upon reaching `progress > 50` without needing to capture an opponent token first.
- **Exact Roll to Finish:** A token can only move if `progress + dice <= 56`. Exact dice roll is required to reach `56`.
- **Legal Moves Handling:**
  - **`0` legal moves:** The turn immediately ends and advances to the next active player (even if the roll was a `6`).
  - **Exactly `1` legal move:** The system **automatically plays** that single move and then resolves bonus rolls or advances the turn.
  - **`2+` legal moves:** The player manually chooses which highlighted legal token to move.

---

## 4. Safe Zones, Blockades & Capturing

- **8 Safe Squares** on the main track:
  - **4 Coloured Start Squares:** Track indices `0` (Red), `13` (Green), `26` (Yellow), `39` (Blue).
  - **4 Star Squares:** Track indices `8`, `21`, `34`, `47`.
  - Tokens on safe squares (as well as home yards and home columns) can never be captured.
- **Protected Same-Colour Blockade:**
  - When **`2` or more tokens of the same colour** occupy the same main-track square, they form a **protected blockade**.
  - An opponent can pass through or land on that square, but **cannot capture** the stacked tokens.
  - When an opponent lands on a protected blockade, their token coexists on the square with the stacked tokens and **no bonus roll** is granted (since no capture occurred).
- **Capturing:**
  - If a player moves a token onto a **non-safe** main-track square occupied by an opponent colour that has **only `1` token** on that square, that opponent token is **captured** and sent back to its Home Yard (`progress = -1`).
  - Capturing at least one opponent token awards a **bonus roll**.

---

## 5. Bonus Rolls & Consecutive Sixes

- **Bonus Roll Triggers:**
  1. Rolling a **`6`** (1st or 2nd consecutive `6`) when at least one legal move exists.
  2. **Capturing** at least one opponent token.
  3. **Entering Center Home** (`progress === 56`) with a token while the player still has unfinished tokens remaining.
- **Three Consecutive Sixes Forfeit:**
  - Rolling a **`6` three times in a row** (`consecutiveSixes === 3`) **immediately forfeits the turn**: the 3rd `6` is discarded without moving any token, `consecutiveSixes` resets to `0`, and play passes to the next active player.
- Rolling `1`–`5` resets `consecutiveSixes` to `0` (a capture on a `1`–`5` roll still grants a bonus roll, starting any new `6` streak from `0`).

---

## 6. Turn Timer & Missed Turns

- **30-Second Turn Timer:** A player has **30 seconds** to complete their turn action (roll and move).
  - Receiving a bonus roll starts a fresh 30-second turn window.
  - *(Note: In local Pass & Play, the 30-second timer is enabled by default and can be toggled off in game setup if casual untimed play is desired.)*
- **Missed Turn & Forfeit:**
  - If the 30-second timer expires before the turn is completed, that turn counts as a **missed turn**, any pending unmoved roll is discarded, `consecutiveSixes` resets to `0`, and play passes to the next active player.
  - Accumulating **4 missed turns** forfeits the match for that player (`forfeited = true`).

---

## 7. Winning & Final Rankings

- A player finishes once all `4` of their tokens reach Center Home (`progress === 56`), locking in their placement (`1st`, `2nd`, `3rd`, ...).
- **All Places Finalized:** The match continues after 1st place is decided until all places are finalized—ending automatically once `<= 1` active (unfinished, non-forfeited) player remains, at which point that remaining player receives the next available placement (and any forfeited players are ranked below finished players).
