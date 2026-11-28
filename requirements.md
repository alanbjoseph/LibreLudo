### Ludo – Project Requirements & Technology Stack (V1)

Objective: Build a lightweight, browser-based multiplayer Ludo game that friends can play together online using a shared room code.

The application should work on mobile phones, tablets and desktop computers without requiring installation.

### 1\. Functional requirements

### A. Game functionality

| Feature         | Requirement                             |
| --------------- | --------------------------------------- |
| Board           | Classic four-colour Ludo board          |
| Players         | 2–4 players                             |
| Tokens          | 4 per player                            |
| Dice            | Six-sided dice, purely random           |
| Token entry     | Roll a 6                                |
| Movement        | Based on dice result                    |
| Capturing       | Send opponent tokens back home          |
| Safe zones      | Protected squares                       |
| Home path       | Separate finishing path for each colour |
| Winning         | First player to finish all four tokens  |
| Turn management | Automatic                               |
| Game mode       | Classic only                            |

We should document the exact rules before implementing the game engine, particularly consecutive sixes, safe squares and finishing conditions.

### B. Multiplayer functionality

| Feature         | Requirement                          |
| --------------- | ------------------------------------ |
| Create room     | Generate a unique room code          |
| Join room       | Enter room code                      |
| Invite friends  | Share room link                      |
| Players         | 2–4                                  |
| Player identity | Display name                         |
| Lobby           | Show joined players                  |
| Start game      | Host starts the game                 |
| Synchronisation | Real-time game updates               |
| Disconnection   | Detect disconnected players          |
| Reconnection    | Resume ongoing game                  |
| Room cleanup    | Automatically expire abandoned rooms |

### C. Website functionality

* Responsive mobile and desktop interface.

* No mandatory registration.

* No application installation.

* No advertisements.

* No payment system.

* No public matchmaking.

* No chat or leaderboard in V1.

### 2\. Technology stack

Keep the technology stack minimal. Avoid unnecessary frameworks and dependencies.

![LalitKushwah (Lalit Kushwah) · GitHub](https://images.openai.com/static-rsc-4/bLVuMPji9euW6BqYuuX-Dx5JboLYw70L165kF94WoL9HYb548NUy7t9M4sS8MUJMh1flWOAKXSxIn8Pkk04PyuAVkOzB40kozz7R2_FjuTv8k7pmdprvZf5c1Rmn3GeyKU-HXmnFDdpyrqlW1YYgVJ8p6O7vXzr6pk3bSK-hTnr2NpaWsYTezjZMOqMgtM4T?purpose=fullsize)

HTML5

Website structure and screens

![Mihai Vancsa - Full Stack Developer](https://images.openai.com/static-rsc-4/ESJreYvVXABxoYnUQDqg1SUdvJIUA3GZL_YT72pobXxnPF3XNHpekygiIfAsRSESLvHqNS-8WKo7684Q6QkM8MhrvNP_u0xIgzZP6lR_pCsFWyO2fg4b860SQT1FbgXIOYQHhT6AsxSHlHgQuESFpUWiA_wMPnTBm-IrY7uUQOyO0XpEG-M0514VHjXIqG9y?purpose=fullsize)

CSS3

Styling, responsive design and animations

![JavaScript color icon in PNG, SVG](https://images.openai.com/static-rsc-4/jMN2BGTZB5xSvYOkcLCJn_8HIc9gj7pG03bcvTAuL9jBFQcOPMABsG5bqeWezNXDkU3K7CUCVfODCJg5-YNbQWCuMLBOsOLq94mtd43sOFpSHgM7CfIcTojkc26T999Qq1qlrW7-2DTcTXlPVQvyf-luQRYpax0YPiXeA7QX3xQPfYJUTsShiezmAoiYmAvJ?purpose=fullsize)

Vanilla JavaScript

Game engine, UI and application logic

![SVG: Pros and Cons. Introduction to Scalable Vector… | by Karina Guerra | Medium](https://images.openai.com/static-rsc-4/X-l0m9PX0LtVCR9zKcoMM68HRpX1AvV52NgHF4RjBolfv8FE_nO1BTW7rZHvXIkLHHHRFleUfpFGrXxxR_lqv2P4fe_gq0i9dnBcnpDghycRh-HaeGGCNKotRErM9d0g3u2TfgF5Zh8r-BZ-LT9dvQ6XsKHplIyOqzKK52UV4QUhdiJdPDW-0D-fCC51BckO?purpose=fullsize)

SVG

Board, tokens, dice and graphics

![Vercel: Qué es, cómo funciona y para qué sirve en Vibe Coding](https://images.openai.com/static-rsc-4/Ca7Cg3XlBo95Pwawi2OY8QCJUVizWNkU7W-3vqXZtjsrbhiYMeJMnI6Ma3_0iWma_xAU9RbLlhi0KM2IKmT0HUfds8U0jyBz0yrMX7ZBw2obcA3efOksz-uh4LWOjS2D2Xn2AlF6dbRbn2lgFlm5t9U37Ltj9yb621EaNrKUJrUYlf6lZWN58qyRG7UcDY6h?purpose=fullsize)

Supabase

Database, authentication and real-time communication

![Experiences That Transform](https://images.openai.com/static-rsc-4/6vtspmlxa8b3Hus_FcDnSGBYWe9emxTDO4bISzTR9TxgME8UZy3OzmlagfYhBDG2mOgNAYrCoWgq7ETbqdZ-bApaSajqC1ff2gYiX9q6vuZi2hVVHnOk_ARzvY3U2W8yFIC-MlzZ4Ci8gh5QBVUQ3OltZnyzeGmY_0wlJcupo2FsgaDlTw8qh0Fa9jJ1kQO7?purpose=fullsize)

Vercel

Website hosting and deployment

No React, no Node.js backend, no Docker, no separate game server and no CSS framework.

Supabase provides the backend infrastructure, so you don't need to maintain your own server.

One important exception: game actions must be validated server-side. Use Supabase Edge Functions for authoritative game operations, with PostgreSQL as the source of truth. Realtime broadcasts or database changes distribute the resulting state to players.

### 3\. Architecture

Player browsers

HTML + CSS + JavaScript + SVG

Supabase

Anonymous Auth · PostgreSQL · Realtime

Edge Functions

Dice generation · Move validation · Turn management · Winner detection

### 4\. Project structure

```text
ludo/
│
├── index.html
│
├── pages/
│   ├── lobby.html
│   └── game.html
│
├── css/
│   ├── main.css
│   ├── board.css
│   └── responsive.css
│
├── js/
│   ├── main.js
│   ├── game/
│   │   ├── engine.js
│   │   ├── rules.js
│   │   ├── movement.js
│   │   └── dice.js
│   ├── ui/
│   │   ├── board.js
│   │   ├── tokens.js
│   │   └── animations.js
│   └── services/
│       ├── supabase.js
│       ├── rooms.js
│       └── multiplayer.js
│
└── supabase/
    ├── migrations/
    └── functions/
        └── game-action/
```

### 5\. Development phases

* Phase 1 – Build the offline game

    * Draw the board using SVG.

    * Implement four player colours and tokens.

    * Implement dice and movement.

    * Implement capturing and safe zones.

    * Implement winning conditions.

    * Test all game rules.

* Phase 2 – Create multiplayer rooms

    * Create room.

    * Generate room code.

    * Join room.

    * Assign player colours.

    * Create waiting lobby.

* Phase 3 – Implement online gameplay

    * Server-side dice generation.

    * Server-side move validation.

    * Real-time synchronisation.

    * Turn management.

    * Reconnection.

* Phase 4 – Testing and deployment

    * Test on multiple browsers.

    * Test mobile responsiveness.

    * Test simultaneous player actions.

    * Test disconnections.

    * Deploy website.

### 6\. Initial development setup

On Debian:

```bash
mkdir ludo
cd ludo

mkdir -p css js/game js/ui js/services
mkdir -p supabase/migrations

touch index.html
touch css/main.css
touch js/main.js
```

You can develop the frontend without Node.js or a build tool. Use a local static web server for development.

For example:

```bash
python3 -m http.server 8000
```

Open `http://localhost:8000`.

Install and configure the Supabase CLI later, when you reach multiplayer development.

### 7\. Decisions to freeze before development

I recommend these defaults:

| Decision              | Selection                                   |
| --------------------- | ------------------------------------------- |
| Game randomness       | Pure random                                 |
| Dice generation       | Cryptographically secure server-side random |
| Room access           | Private                                     |
| Player authentication | Anonymous                                   |
| Player names          | User-provided                               |
| Board rendering       | SVG                                         |
| Game state            | Server-authoritative                        |
| Frontend              | Static website                              |
| Hosting               | Vercel                                      |
| Backend               | Supabase                                    |

One important point: Anonymous authentication is still useful even without registration. It gives each player a persistent identity for room membership and reconnection.

### Today's development target

Do not attempt the entire application today.

Aim to finish:

* Project folder and initial HTML/CSS/JS setup.

* Responsive Ludo board using SVG.

* Four player home areas.

* 16 tokens.

* Dice interface.

* Basic token movement.

Once this works locally, proceed to implementing and testing the complete Classic Ludo rules engine.

The goal is to keep the application small, understandable and maintainable rather than introducing infrastructure that the game doesn't need.
