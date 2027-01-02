// Free calls between two browsers. Rooms live in memory only: nothing about them is stored.
// The server passes the browsers' messages along without reading them (they're encrypted with a
// key in the link's #fragment, which browsers never send), and its TURN server relays the audio of calls.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../../http/errors.ts';

export const LINK_TTL_MS = 24 * 60 * 60_000;
export const POLL_WAIT_MS = 15_000;
/** A peer that hasn't polled for this long has gone (a poll is at most POLL_WAIT_MS). */
export const GONE_MS = 40_000;
const MAX_ROOMS = 50_000;
const INBOX_MAX = 50;
/** Wrong passwords before a link stops working for good. */
export const MAX_WRONG = 20;
/** Undelivered messages in all rooms together, in characters: a flood must not use up the memory. */
export const MAX_HELD = 32_000_000;

export type TalkEvent =
  | { seq: number; type: 'joined' }
  | { seq: number; type: 'left' }
  | { seq: number; type: 'signal'; data: string };

type NewEvent = { type: 'joined' | 'left' } | { type: 'signal'; data: string };

interface Peer {
  token: string;
  inbox: TalkEvent[];
  seq: number;
  seenAt: number;
  /** Ends the waiting poll, if there is one. */
  wake: (() => void) | null;
}

interface Room {
  expiresAt: number;
  peers: Peer[];
  /** Of a proof the browsers derive from the password and the link's key: neither reaches us. */
  lock: Buffer | null;
  wrong: number;
}

const hash = (text: string): Buffer => createHash('sha256').update(text).digest();

const randomId = (): string => randomBytes(16).toString('base64url');

const expired = (): HttpError =>
  new HttpError(404, 'link_expired', 'This link has expired or doesn’t exist. Links work for 24 hours.');

export function createRooms({ now = Date.now }: { now?: () => number } = {}) {
  const rooms = new Map<string, Room>();
  let held = 0;
  const size = (events: TalkEvent[]): number =>
    events.reduce((sum, event) => sum + (event.type === 'signal' ? event.data.length : 0), 0);
  const setInbox = (peer: Peer, inbox: TalkEvent[]): void => {
    held += size(inbox) - size(peer.inbox);
    peer.inbox = inbox;
  };

  const find = (id: string): Room => {
    const room = rooms.get(id);
    if (!room || room.expiresAt <= now()) throw expired();
    return room;
  };
  const member = (room: Room, token: string): Peer => {
    const peer = room.peers.find((p) => p.token === token);
    if (!peer) throw new HttpError(409, 'not_in_call', 'You’re no longer connected. Join again.');
    return peer;
  };
  const push = (peer: Peer, event: NewEvent): void => {
    peer.seq += 1;
    setInbox(peer, [...peer.inbox, { seq: peer.seq, ...event }].slice(-INBOX_MAX));
    peer.wake?.();
  };
  const remove = (room: Room, peer: Peer): void => {
    room.peers = room.peers.filter((p) => p !== peer);
    setInbox(peer, []);
    peer.wake?.();
    for (const other of room.peers) push(other, { type: 'left' });
  };

  return {
    create(proof?: string): { id: string; expiresAt: string } {
      if (rooms.size >= MAX_ROOMS) {
        throw new HttpError(503, 'busy', 'Too many links right now. Try again later.');
      }
      const id = randomId();
      const expiresAt = now() + LINK_TTL_MS;
      rooms.set(id, { expiresAt, peers: [], lock: proof ? hash(proof) : null, wrong: 0 });
      return { id, expiresAt: new Date(expiresAt).toISOString() };
    },

    /** `resume`: the token from before a reload keeps the same place. */
    join(id: string, resume?: string, proof?: string): { peer: string; others: number; expiresAt: number } {
      const room = find(id);
      if (room.lock) {
        if (room.wrong >= MAX_WRONG) {
          throw new HttpError(403, 'link_locked', 'Too many wrong passwords. Ask for a new link.');
        }
        if (!proof) throw new HttpError(403, 'wrong_password', 'This link needs a password.');
        if (!timingSafeEqual(hash(proof), room.lock)) {
          room.wrong += 1;
          throw new HttpError(403, 'wrong_password', 'Wrong password.');
        }
      }
      const again = resume ? room.peers.find((p) => p.token === resume) : undefined;
      if (again) {
        setInbox(again, []);
        again.seenAt = now();
        return { peer: again.token, others: room.peers.length - 1, expiresAt: room.expiresAt };
      }
      if (room.peers.length >= 2) {
        throw new HttpError(409, 'call_full', 'Two people are already using this link.');
      }
      const peer: Peer = { token: randomId(), inbox: [], seq: 0, seenAt: now(), wake: null };
      for (const other of room.peers) push(other, { type: 'joined' });
      room.peers.push(peer);
      return { peer: peer.token, others: room.peers.length - 1, expiresAt: room.expiresAt };
    },

    /** To the other person, if they're there. */
    send(id: string, token: string, data: string): void {
      const room = find(id);
      const me = member(room, token);
      me.seenAt = now();
      if (held + data.length > MAX_HELD) {
        throw new HttpError(503, 'busy', 'The server is busy. Try again in a minute.');
      }
      for (const other of room.peers) if (other !== me) push(other, { type: 'signal', data });
    },

    /** Events after `after`, waiting up to POLL_WAIT_MS for one. Kept until a later poll confirms them. */
    async poll(id: string, token: string, after: number): Promise<TalkEvent[]> {
      const me = member(find(id), token);
      setInbox(
        me,
        me.inbox.filter((event) => event.seq > after),
      );
      me.seenAt = now();
      if (!me.inbox.length) {
        me.wake?.();
        await new Promise<void>((resolve) => {
          const done = (): void => {
            clearTimeout(timer);
            if (me.wake === done) me.wake = null;
            resolve();
          };
          const timer = setTimeout(done, POLL_WAIT_MS);
          me.wake = done;
        });
      }
      me.seenAt = now();
      return [...me.inbox];
    },

    leave(id: string, token: string): void {
      const room = rooms.get(id);
      const me = room?.peers.find((p) => p.token === token);
      if (room && me) remove(room, me);
    },

    /** Drops expired rooms and peers that stopped polling. */
    sweep(): void {
      const t = now();
      for (const [id, room] of rooms) {
        if (room.expiresAt <= t) {
          for (const peer of room.peers) {
            setInbox(peer, []);
            peer.wake?.();
          }
          rooms.delete(id);
          continue;
        }
        for (const peer of room.peers) if (!peer.wake && t - peer.seenAt > GONE_MS) remove(room, peer);
      }
    },

    /** Answers every waiting poll, so the server can stop. */
    wakeAll(): void {
      for (const room of rooms.values()) for (const peer of room.peers) peer.wake?.();
    },

    get size(): number {
      return rooms.size;
    },
  };
}

export type Rooms = ReturnType<typeof createRooms>;

/**
 * Time-limited TURN login (coturn's --use-auth-secret): username "expiry:random", password
 * base64(HMAC-SHA1(secret, username)). https://github.com/coturn/coturn/blob/master/README.turnserver
 */
export function turnLogin(secret: string, expiresAt: number): { username: string; credential: string } {
  const username = `${Math.floor(expiresAt / 1000)}:${randomBytes(6).toString('base64url')}`;
  return { username, credential: createHmac('sha1', secret).update(username).digest('base64') };
}
