'use client';

import type { RoomStatePayload } from '@pokerroom/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Socket, io } from 'socket.io-client';
import { API_URL } from './api';
import { uuid } from './utils';

export type ConnStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface RoomError {
  code: string;
  message: string;
}

type AckRes<T> = { ok: true; data: T } | { ok: false; error: RoomError };

/**
 * Connects to the room over Socket.IO and keeps the latest server view.
 * - Server is authoritative; the client only renders `payload` and sends intents.
 * - Updates with an older version than the current one are ignored.
 * - On every (re)connect the client re-joins, which returns a full resync.
 */
export function useRoom(code: string, token: string | null, password: string | null) {
  const [payload, setPayload] = useState<RoomStatePayload | null>(null);
  const [conn, setConn] = useState<ConnStatus>('connecting');
  const [joinError, setJoinError] = useState<RoomError | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const versionRef = useRef(0);
  const clockOffset = useRef(0);

  const accept = useCallback((p: RoomStatePayload, force = false) => {
    if (!force && p.state.version < versionRef.current) return;
    versionRef.current = p.state.version;
    clockOffset.current = p.state.serverNow - Date.now();
    setPayload(p);
  }, []);

  useEffect(() => {
    if (!token) return;
    const socket = io(API_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
    });
    socketRef.current = socket;

    const join = () => {
      socket.emit('room:join', { code, ...(password ? { password } : {}) }, (res: AckRes<RoomStatePayload>) => {
        if (res.ok) {
          setJoinError(null);
          versionRef.current = 0; // full resync after (re)connect
          accept(res.data, true);
        } else {
          setJoinError(res.error);
        }
      });
    };

    socket.on('connect', () => {
      setConn('connected');
      join();
    });
    socket.on('disconnect', () => setConn('reconnecting'));
    socket.io.on('reconnect_attempt', () => setConn('reconnecting'));
    socket.on('connect_error', (err) => {
      setConn(socket.active ? 'reconnecting' : 'offline');
      if (err.message === 'UNAUTHORIZED') setJoinError({ code: 'UNAUTHORIZED', message: 'Your identity was not recognised. Please sign in again.' });
    });
    socket.on('room:state', (p: RoomStatePayload) => accept(p));
    socket.on('session:ended', (p: { sessionId: string }) => setEnded(p.sessionId));
    socket.on('room:removed', () => setRemoved(true));

    // Coming back to a backgrounded tab: ask for a fresh view in case updates were missed.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && socket.connected) {
        socket.emit('room:resync', {}, (res: AckRes<RoomStatePayload>) => res.ok && accept(res.data, true));
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [code, token, password, accept]);

  const send = useCallback(<T = unknown>(event: string, data: Record<string, unknown> = {}): Promise<T> => {
    return new Promise((resolve, reject) => {
      const s = socketRef.current;
      if (!s || !s.connected) return reject({ code: 'OFFLINE', message: 'Not connected – reconnecting…' } satisfies RoomError);
      const timer = setTimeout(() => reject({ code: 'TIMEOUT', message: 'The server did not respond' } satisfies RoomError), 10_000);
      s.emit(event, data, (res: AckRes<T>) => {
        clearTimeout(timer);
        if (res.ok) resolve(res.data);
        else reject(res.error);
      });
    });
  }, []);

  const act = useCallback(
    (action: string, amount?: number) => {
      const p = payload;
      if (!p?.state.hand) return Promise.reject({ code: 'NO_HAND', message: 'No hand in progress' });
      return send('game:action', {
        actionId: uuid(),
        handNumber: p.state.hand.handNumber,
        version: p.state.version,
        action,
        ...(amount !== undefined ? { amount } : {}),
      });
    },
    [payload, send],
  );

  /** Current time in server clock. */
  const serverNow = useCallback(() => Date.now() + clockOffset.current, []);

  return { payload, conn, joinError, ended, removed, send, act, serverNow };
}
