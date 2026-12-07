# Pokémon Arena! Web Game

## Creator
Zach Snyder - 2026

## Project Overview
Pokémon Arena! is my personal web-based adaptation of the physical tabletop game I created back in May of 2026. You can currently play as either Charizard, Gengar, Pikachu, or Umbreon, and use their custom decks to strategically reduce your opponent's HP to $0$.

This project acts as a full-stack web application with an autonomous AI opponent. There is currently an LLM opponent, however, the API key being used is a free version on OpenRouter, so realistically, you can only get a few turns out of the LLM before the opponent will switch back to the Offline Bot. It utilizes a robust Node.js/JavaScript backend to calculate all game states, rules, and combat math, while a React/Tailwind frontend serves as the digital playmat.

## Architecture
*   **Backend (Node.js/JavaScript):** An object-oriented state engine that strictly enforces the game's rules, turn phases, resource management (EP/AP), and combat mathematics.
*   **Frontend (React & Tailwind CSS):** A responsive UI displaying the player's mat, hand, stats, active cards, and resources. 
*   **AI Opponent:** An LLM agent (OpenRouter, default `nvidia/nemotron-3.5-lightning:free`) receives the current game state plus the engine's list of legal moves as JSON and returns one of them as a JSON action. The engine re-validates every answer; on any failure an offline random bot plays instead. The API key stays on the server (`/api/opponent`); see `.env.example` and `CLAUDE.md`.
*   **Dynamic Narrative:** The LLM agent will also provide real-time, in-character commentary based on the combat logs and status effects.

## AI Integration
This project is still in active development and being built using an AI coding agent pipeline using Claude Sonnet 5.5 integrated into my terminal in VSCdoe. 


## Desktop App (Windows)

```
cd client && npm install
cd ../desktop && npm install
npm run dist
```

This creates an installer (`pokemonArenaSetup-<version>.exe`) and a portable app (`pokemonArenaPortable-<version>.exe`) in `desktop/release/`. The app is not code-signed, so Windows SmartScreen will warn on first run ("More info" > "Run anyway"). Playing against the Offline Bot needs no internet; the LLM opponent and online play use the hosted server.

## No Setup - Active Game & Rules Links

- [Pokemon Arena! Web Game](https://pokemon-arena-game.onrender.com/)
- [Pokemon Arena! Rules](https://pokemon-arena-rules.onrender.com/home/overview)
