/** Tells the game page it is inside the desktop app, and where the online-play socket is. */
const { contextBridge } = require('electron');

const PREFIX = '--arena-ws=';
const arg = process.argv.find(a => a.startsWith(PREFIX));

contextBridge.exposeInMainWorld('arenaDesktop', { wsUrl: arg ? arg.slice(PREFIX.length) : null });
