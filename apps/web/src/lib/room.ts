import { api, ApiError } from './api.ts';
import type { Joined, Sealer, Signal, TalkEvent } from './talk.ts';

export interface RoomHandlers {
  /** At the start, and again with a new place after being dropped (a sleeping laptop). */
  entered(others: number): Promise<void> | void;
  event(event: TalkEvent): Promise<void> | void;
  /** One of the handlers above failed; the connection to the room is fine. */
  failed(err: unknown): void;
  /** No longer in the room: the link expired, or someone took the place. */
  lost(err: unknown): void;
}

export interface RoomLink {
  iceServers(): RTCIceServer[];
  send(signal: Signal): Promise<void>;
  listen(handlers: RoomHandlers): void;
  leave(): void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** This tab's place in a room, so a reload keeps it. */
const place = {
  get(id: string): string | undefined {
    try {
      return sessionStorage.getItem(`talk:${id}`) ?? undefined;
    } catch {
      return undefined;
    }
  },
  set(id: string, peer: string | null): void {
    try {
      if (peer === null) sessionStorage.removeItem(`talk:${id}`);
      else sessionStorage.setItem(`talk:${id}`, peer);
    } catch {
      // Not kept: a reload joins as someone new.
    }
  },
};

/** Takes one of a link's two places. Throws an ApiError if the link expired or is full. */
export async function enterRoom(id: string, box: Sealer, proof?: string): Promise<RoomLink> {
  const post = <T>(action: string, body: object) =>
    api<T>(`/api/talk/${id}/${action}`, { method: 'POST', body });
  const enter = async (peer?: string): Promise<Joined> => {
    const joined = await post<Joined>('join', { peer, proof });
    place.set(id, joined.peer);
    return joined;
  };
  let me = await enter(place.get(id));
  let live = true;
  let after = 0;

  const listen = async (on: RoomHandlers) => {
    const run = async (step: () => Promise<void> | void) => {
      try {
        await step();
      } catch (err) {
        if (live) on.failed(err);
      }
    };
    // Not awaited: an answer must be able to arrive while the offer is still being sent.
    void run(() => on.entered(me.others));
    let failures = 0;
    while (live) {
      try {
        const { events } = await post<{ events: TalkEvent[] }>('poll', { peer: me.peer, after });
        failures = 0;
        for (const event of events) {
          if (!live) return;
          if (event.seq <= after) continue;
          after = event.seq;
          await run(() => on.event(event));
        }
      } catch (err) {
        if (!live) return;
        const dropped = err instanceof ApiError && err.code === 'not_in_call';
        const gone = err instanceof ApiError && err.status === 404;
        try {
          if (gone) throw err;
          if (dropped) {
            me = await enter();
            after = 0;
            void run(() => on.entered(me.others));
            continue;
          }
        } catch (final) {
          // A failed connection is worth another try; an answer of "no" isn't.
          if (final instanceof ApiError && [403, 404, 409].includes(final.status)) {
            if (live) on.lost(final);
            live = false;
            return;
          }
        }
        failures += 1;
        await sleep(Math.min(1000 * 2 ** failures, 15_000));
      }
    }
  };

  return {
    iceServers: () => me.iceServers,
    send: async (signal) => post<undefined>('send', { peer: me.peer, data: await box.seal(signal) }),
    listen: (handlers) => void listen(handlers),
    leave() {
      if (!live) return;
      live = false;
      place.set(id, null);
      // keepalive: it still goes out when the tab is closing.
      void fetch(`/api/talk/${id}/leave`, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ peer: me.peer }),
        credentials: 'same-origin',
        referrerPolicy: 'same-origin',
      }).catch(() => undefined);
    },
  };
}
