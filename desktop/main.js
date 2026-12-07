/**
 * Desktop app (Electron main process). It shows the same build as the website (client/dist) from a
 * private app://arena/ address, so every "/assets/..." and "/api/..." path works unchanged and saved
 * settings persist. No local web server, no open port. See lib/serve.js.
 */
const { app, BrowserWindow, Menu, net, protocol, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createHandler, zoomFactorFor, APP_HOST, APP_ORIGIN, DESIGN_W, DESIGN_H } = require('./lib/serve');
const { SERVER_URL } = require('./config');

const WEB_ROOT = app.isPackaged
  ? path.join(process.resourcesPath, 'web')
  : path.resolve(__dirname, '..', 'client', 'dist');
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);

let window = null;

function builtRulesHash() {
  try {
    return JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'rules-hash.json'), 'utf8')).rules;
  } catch {
    return null;
  }
}

function socketUrl() {
  const url = new URL('/ws', SERVER_URL);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  window = new BrowserWindow({
    width: Math.min(DESIGN_W, width),
    height: Math.min(DESIGN_H, height),
    useContentSize: true,
    minWidth: 960,
    minHeight: 540,
    show: false,
    backgroundColor: '#0b0b14',
    title: 'Pokemon Arena!',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [`--arena-ws=${socketUrl()}`],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });

  const contents = window.webContents;
  const fit = () => {
    if (!window || window.isDestroyed()) return;
    const [w, h] = window.getContentSize();
    contents.setZoomFactor(zoomFactorFor(w, h));
  };
  for (const event of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
    window.on(event, fit);
  }
  contents.on('did-finish-load', fit);

  window.once('ready-to-show', () => {
    if (width < DESIGN_W || height < DESIGN_H) window.maximize();
    window.show();
  });
  window.on('closed', () => { window = null; });

  // The game never leaves app://arena; web links (the rules site) open in the normal browser
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault();
  });

  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      window.setFullScreen(!window.isFullScreen());
      event.preventDefault();
    } else if (!app.isPackaged && input.key === 'F12') {
      contents.toggleDevTools();
    }
  });

  window.loadURL(`${APP_ORIGIN}/index.html`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.zachsnyder.pokemonarena');
    Menu.setApplicationMenu(null);

    if (!fs.existsSync(path.join(WEB_ROOT, 'index.html'))) {
      console.error(`No game build at ${WEB_ROOT}. Run "npm run build:web" first.`);
      app.exit(1);
      return;
    }

    const handle = createHandler({
      webRoot: WEB_ROOT,
      serverUrl: SERVER_URL,
      fetchImpl: (url, options) => net.fetch(url, options),
      rulesHash: builtRulesHash()
    });
    protocol.handle('app', request => (new URL(request.url).host === APP_HOST ? handle(request) : new Response(null, { status: 404 })));

    session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(ALLOWED_PERMISSIONS.has(permission)));
    session.defaultSession.setPermissionCheckHandler((contents, permission) => ALLOWED_PERMISSIONS.has(permission));

    // Start waking the sleeping server now; failure just means we are offline
    net.fetch(new URL('/healthz', SERVER_URL).toString()).catch(() => {});

    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
