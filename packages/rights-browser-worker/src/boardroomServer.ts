import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { WebSocket, WebSocketServer } from 'ws';
import { isBoardroomSpecialistPage, parseBoardroomPublicPage } from '@indii/shared';
import type { BoardroomAssignment } from './boardroomControl.js';
import { BoardroomNavigationError, BoardroomSession } from './boardroomSession.js';
import { boardroomStartupDiagnostic, type BoardroomStartupPhase } from './boardroomStartupDiagnostic.js';

const projectId = process.env.BOARDROOM_FIREBASE_PROJECT_ID;
if (!projectId || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error('Boardroom browser requires a Firebase project and production token verification.');
}
const auth = getAuth(initializeApp({ projectId }));
const origins = new Set((process.env.BOARDROOM_CLIENT_ORIGINS ?? 'https://app.indii.music,https://indii.music').split(','));

interface SessionEntry {
  id: string;
  socket?: WebSocket;
  browser?: BoardroomSession;
  expiresAt: number;
  detachTimer?: ReturnType<typeof setTimeout>;
  closing?: Promise<void>;
}

const sessions = new Map<string, SessionEntry>();
const maxSessions = 4;
const sessionLifetime = 15 * 60_000;
const reconnectWindow = 45_000;

function releaseSession(owner: string, entry: SessionEntry) {
  if (entry.closing) return entry.closing;
  clearTimeout(entry.detachTimer);
  entry.closing = (async () => {
    try {
      await entry.browser?.close();
    } finally {
      if (sessions.get(owner) === entry) sessions.delete(owner);
    }
  })().catch(() => {});
  return entry.closing;
}

function assignmentFrom(input: unknown): BoardroomAssignment {
  if (!input || typeof input !== 'object') throw new Error('Mission assignment required');
  const { requestId, stepId, agentId } = input as Record<string, unknown>;
  if (typeof requestId !== 'string' || typeof stepId !== 'string' || typeof agentId !== 'string'
      || ![requestId, stepId, agentId].every(id => /^[a-z0-9._:-]{1,128}$/i.test(id))) {
    throw new Error('Invalid mission assignment');
  }
  return { requestId, stepId, agentId };
}

const sockets = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
// Cloud Run reserves some paths ending in z; use this route for public probes too.
const server = createServer((request, response) => {
  response.writeHead(request.url === '/health' ? 200 : 404).end();
});

server.on('upgrade', (request, socket, head) => {
  if (request.url !== '/boardroom' || !origins.has(request.headers.origin ?? '') || sockets.clients.size >= maxSessions * 2) {
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(request, socket, head, client => sockets.emit('connection', client));
});

sockets.on('connection', socket => {
  const startedAt = Date.now();
  let startupPhase: BoardroomStartupPhase = 'await_open';
  const startup = (phase: BoardroomStartupPhase, error?: unknown) => {
    startupPhase = phase;
    console.log(JSON.stringify(boardroomStartupDiagnostic(phase, Date.now() - startedAt, error)));
  };
  startup('await_open');
  let session: BoardroomSession | undefined;
  let entry: SessionEntry | undefined;
  let owner: string | undefined;
  let busy = false;
  let activeDownload: AbortController | undefined;
  let detachNavigation: (() => void) | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const authTimeout = setTimeout(() => {
    const error = new Error('Startup deadline');
    error.name = 'TimeoutError';
    startup(startupPhase, error);
    socket.close(1008, 'Sign-in required');
  }, 8000);
  let lifetime: ReturnType<typeof setTimeout> | undefined;
  const send = (event: object) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
  };

  socket.once('close', code => {
    clearTimeout(refreshTimer);
    detachNavigation?.();
    activeDownload?.abort();
    clearTimeout(authTimeout);
    clearTimeout(lifetime);
    if (!owner || !entry || entry.socket !== socket) return;

    if (code === 1000 || !entry.browser || entry.expiresAt <= Date.now()) {
      releaseSession(owner, entry);
      return;
    }

    entry.browser.control.disconnect();
    entry.socket = undefined;
    const ownerId = owner;
    const detachedEntry = entry;
    entry.detachTimer = setTimeout(
      () => releaseSession(ownerId, detachedEntry),
      Math.min(reconnectWindow, Math.max(0, entry.expiresAt - Date.now())),
    );
  });

  socket.once('message', raw => {
    void (async () => {
      const message = JSON.parse(raw.toString());
      if (message?.type !== 'open' || typeof message.token !== 'string' || typeof message.url !== 'string') {
        throw new Error('Open request required');
      }
      const requestedPage = parseBoardroomPublicPage(message.url);
      if (!requestedPage) throw new BoardroomNavigationError('Enter a public HTTPS address.');
      startup('verify_sign_in');
      const identity = await auth.verifyIdToken(message.token, true);
      if (identity.firebase.sign_in_provider === 'anonymous' || socket.readyState !== WebSocket.OPEN) {
        throw new Error('Signed-in account required');
      }

      const existing = sessions.get(identity.uid);
      if (existing && message.replaceExisting === true) {
        existing.socket?.close(1000, 'Browser moved to another window');
        await releaseSession(identity.uid, existing);
      } else if (existing?.closing) {
        await existing.closing;
      } else if (existing && !existing.socket && existing.expiresAt <= Date.now()) {
        await releaseSession(identity.uid, existing);
      }
      if (socket.readyState !== WebSocket.OPEN) return;
      const previous = sessions.get(identity.uid);
      const resumed = Boolean(previous
        && typeof message.resumeId === 'string'
        && previous.id === message.resumeId
        && !previous.socket
        && !previous.closing
        && previous.browser
        && previous.expiresAt > Date.now());

      if (previous && !resumed) {
        send({ type: 'error', code: 'session_conflict', message: 'A live browser is open in another window. Start a new session here to disconnect the other window.' });
        socket.close(1008);
        return;
      }
      if (!resumed && sessions.size >= maxSessions) {
        send({ type: 'error', message: 'A live browser is busy or already open. Close it and retry.' });
        socket.close(1008);
        return;
      }

      owner = identity.uid;
      entry = resumed
        ? previous!
        : { id: randomUUID(), expiresAt: Date.now() + sessionLifetime };
      clearTimeout(entry.detachTimer);
      entry.socket = socket;
      sessions.set(owner, entry);
      lifetime = setTimeout(() => socket.close(1000, 'Session expired'), entry.expiresAt - Date.now());
      clearTimeout(authTimeout);

      startup('launch_browser');
      session = entry.browser ?? await BoardroomSession.open(process.env.CHROME_BIN);
      if (socket.readyState !== WebSocket.OPEN) {
        await session.close();
        return;
      }
      entry.browser = session;

      const active = session;
      const captureFrame = async () => {
        // Public pages can redirect while a screenshot waits for fonts. Keep
        // the version fence, but recapture rather than reporting ready without
        // ever sending the state the client needs to issue its first operation.
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          const state = active.control.state;
          const url = active.url;
          const frame = await active.frame();
          if (socket.readyState !== WebSocket.OPEN) return;
          const current = active.control.state;
          const outcome = socket.bufferedAmount > 1024 * 1024 ? 'backpressure'
            : state.navigationGeneration !== current.navigationGeneration || url !== active.url
              || state.controlGeneration !== current.controlGeneration ? 'page_changed' : 'sent';
          console.log(JSON.stringify({ ...boardroomStartupDiagnostic('first_frame', Date.now() - startedAt),
            outcome, attempt, ...(outcome === 'sent' ? { bytes: frame.length } : {}) }));
          if (outcome !== 'sent') continue;
          send({ type: 'state', ...state, url });
          socket.send(frame, { binary: true });
          return;
        }
        throw new BoardroomNavigationError('The page is still changing. Reconnect to retry the live browser.');
      };
      let frameDelivery = Promise.resolve();
      const sendFrame = () => {
        const delivery = frameDelivery.catch(() => {}).then(captureFrame);
        frameDelivery = delivery;
        return delivery;
      };

      if (resumed) active.control.reconnect();
      if (!resumed || active.url !== requestedPage.href) {
        startup('navigate');
        await active.navigateAsArtist(requestedPage.href, active.control.state);
      }
      send({ type: 'session', resumeId: entry.id, supportsViewportResize: true });
      startup('first_frame');
      await sendFrame();
      let navigationRefreshPending = false;
      // SPA navigation can happen after an input's capture completed. Publish
      // its new version without requiring the artist's next action to fail.
      detachNavigation = active.onNavigation(() => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          if (socket.readyState !== WebSocket.OPEN || navigationRefreshPending || busy) return;
          navigationRefreshPending = true;
          void sendFrame().catch(error => {
            console.log(JSON.stringify(boardroomStartupDiagnostic('first_frame', Date.now() - startedAt, error)));
          }).finally(() => { navigationRefreshPending = false; });
        }, 200);
      });

      socket.on('message', rawInput => {
        let input;
        try {
          input = JSON.parse(rawInput.toString());
          if (!input || typeof input.type !== 'string') return;
        } catch {
          socket.close(1008, 'Invalid browser request');
          return;
        }
        const reply = (response: object) => send({ ...response, requestId: input.requestId });

        // Revocation must fence an in-flight specialist read even while the page is busy.
        if (input.type === 'takeover') {
          activeDownload?.abort();
          active.control.takeOver();
          send({ type: 'state', ...active.control.state, url: active.url });
          if (!busy) send({ type: 'ready' });
          return;
        }
        if (busy) {
          reply({ type: 'error', message: 'Wait for the current browser action to finish.' });
          return;
        }

        busy = true;
        void (async () => {
          const { controlGeneration, navigationGeneration } = input;
          const version = { controlGeneration, navigationGeneration };
          switch (input.type) {
            case 'grant':
              if (!isBoardroomSpecialistPage(active.url)
                  || !active.control.giveControl(assignmentFrom(input.assignment), version)) {
                throw new Error('The page or browser owner changed.');
              }
              break;
            case 'specialist_read': {
              const assignment = assignmentFrom(input.assignment);
              let page = await active.readAsSpecialist(assignment, version);
              if (typeof input.url !== 'string') throw new Error('A public address is required.');
              const requestedUrl = new URL(input.url).href;
              const spotifyHome = requestedUrl === 'https://artists.spotify.com/'
                && page.url === 'https://artists.spotify.com/home';
              if (requestedUrl !== page.url && !spotifyHome) {
                await active.followAsSpecialist(requestedUrl, assignment, version);
                page = await active.readAsSpecialist(assignment, active.control.state);
              }
              reply({ type: 'specialist_result', page });
              break;
            }
            case 'specialist_download_font': {
              if (typeof input.family !== 'string' || typeof input.requestId !== 'string') {
                throw new Error('A font family and request are required.');
              }
              activeDownload = new AbortController();
              try {
                const result = await active.downloadFontAsSpecialist(
                  input.family, assignmentFrom(input.assignment), version, activeDownload.signal,
                );
                if (socket.readyState !== WebSocket.OPEN || activeDownload.signal.aborted) return;
                reply({ type: 'specialist_font', filename: result.filename, size: result.bytes.byteLength });
                // Complete the archive transfer before a screenshot competes
                // for the socket's bounded outgoing buffer.
                await new Promise<void>((resolve, reject) => {
                  socket.send(result.bytes, { binary: true }, error => error ? reject(error) : resolve());
                });
              } finally {
                activeDownload = undefined;
              }
              break;
            }
            case 'resize': await active.resizeAsArtist(input.width, input.height, version); break;
            case 'navigate': await active.navigateAsArtist(input.url, version); break;
            case 'back':
            case 'forward':
            case 'reload': await active.historyAsArtist(input.type, version); break;
            case 'click': await active.clickAsArtist(input.x, input.y, version); break;
            case 'scroll': await active.scrollAsArtist(input.x, input.y, version); break;
            case 'key': await active.keyAsArtist(input.key, version); break;
            case 'text': await active.typeAsArtist(input.text, version); break;
            case 'capture': {
              const page = await active.captureAsArtist(version);
              send({ type: 'capture', page });
              break;
            }
            default: throw new Error('Unsupported browser operation');
          }
          await sendFrame();
        })().catch(async error => {
          const message = error instanceof BoardroomNavigationError
            ? error.message
            : 'The browser could not complete that action. Check the displayed page and who has control.';
          reply({ type: 'error', message });
          await sendFrame().catch(() => {});
        }).finally(() => {
          busy = false;
          send({ type: 'ready' });
        });
      });
      startup('ready');
      send({ type: 'ready' });
    })().catch(error => {
      startup(startupPhase, error);
      const message = error instanceof BoardroomNavigationError
        ? error.message
        : 'Could not start the live browser. Check sign-in and the address.';
      send({ type: 'error', message });
      socket.close(1008);
    });
  });

  socket.on('error', () => socket.terminate());
});

server.listen(Number(process.env.PORT ?? 8080));
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close();
    for (const socket of sockets.clients) socket.terminate();
    for (const [owner, entry] of sessions) releaseSession(owner, entry);
  });
}
