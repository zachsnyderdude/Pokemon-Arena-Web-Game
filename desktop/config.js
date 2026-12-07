/** The hosted game server: it runs online matches and holds the LLM opponent's API key. */
const SERVER_URL = process.env.ARENA_SERVER_URL || 'https://pokemon-arena-game.onrender.com/';

module.exports = { SERVER_URL };
