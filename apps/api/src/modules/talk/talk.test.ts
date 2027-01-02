import { generatePhrase } from '@app/shared/passphrase';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTestApp, ORIGIN, sessionCookie, solveAltcha } from '../../../test/app.ts';
import { createTestDatabase, type TestDatabase } from '../../../test/db.ts';
import { accounts } from '../../db/schema.ts';
import { createRooms, GONE_MS, LINK_TTL_MS, MAX_HELD, MAX_WRONG, POLL_WAIT_MS, turnLogin } from './rooms.ts';

const SECRET = 'a'.repeat(32);

async function signedUp(app: FastifyInstance): Promise<{ id: string; cookie: string }> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    headers: { origin: ORIGIN },
    payload: { phrase: generatePhrase(), altcha: await solveAltcha(app) },
  });
  return { id: response.json<{ id: string }>().id, cookie: sessionCookie(response) };
}

describe('rooms', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets two people in, tells each about the other, and passes messages along', async () => {
    const rooms = createRooms();
    const { id } = rooms.create();
    const a = rooms.join(id);
    expect(a.others).toBe(0);
    const b = rooms.join(id);
    expect(b.others).toBe(1);
    expect(() => rooms.join(id)).toThrow(expect.objectContaining({ code: 'call_full' }));

    rooms.send(id, b.peer, 'offer');
    const events = await rooms.poll(id, a.peer, 0);
    expect(events).toEqual([
      { seq: 1, type: 'joined' },
      { seq: 2, type: 'signal', data: 'offer' },
    ]);
    // Kept until a later poll confirms them: a lost answer loses nothing.
    expect(await rooms.poll(id, a.peer, 0)).toHaveLength(2);

    rooms.leave(id, b.peer);
    expect(await rooms.poll(id, a.peer, 2)).toEqual([{ seq: 3, type: 'left' }]);
    expect(() => rooms.send(id, b.peer, 'x')).toThrow(expect.objectContaining({ code: 'not_in_call' }));
    expect(rooms.join(id).others).toBe(1);
  });

  it('holds a limited amount of undelivered messages, and frees it in every way a message goes', async () => {
    let now = 0;
    const rooms = createRooms({ now: () => now });
    const big = 'x'.repeat(MAX_HELD / 2);
    const fill = () => {
      const { id } = rooms.create();
      const a = rooms.join(id).peer;
      const b = rooms.join(id).peer;
      rooms.send(id, a, big);
      rooms.send(id, a, big);
      expect(() => rooms.send(id, a, 'x')).toThrow(expect.objectContaining({ code: 'busy' }));
      return { id, a, b };
    };
    // Confirmed by the next poll.
    let room = fill();
    const events = await rooms.poll(room.id, room.b, 0);
    rooms.send(room.id, room.b, '');
    void rooms.poll(room.id, room.b, events.at(-1)?.seq ?? 0);
    // Left, reloaded, expired.
    room = fill();
    rooms.leave(room.id, room.b);
    room = fill();
    rooms.join(room.id, room.b);
    fill();
    now += LINK_TTL_MS + 1;
    rooms.sweep();
    fill();
  });

  it('wakes a waiting poll when a message arrives, or answers empty after a while', async () => {
    vi.useFakeTimers();
    const rooms = createRooms();
    const { id } = rooms.create();
    const a = rooms.join(id);
    const b = rooms.join(id);

    const waiting = rooms.poll(id, b.peer, 0);
    rooms.send(id, a.peer, 'answer');
    expect(await waiting).toEqual([{ seq: 1, type: 'signal', data: 'answer' }]);

    const empty = rooms.poll(id, b.peer, 1);
    await vi.advanceTimersByTimeAsync(POLL_WAIT_MS);
    expect(await empty).toEqual([]);
  });

  it('keeps a reloaded page in its place, and drops someone who stopped polling', async () => {
    let now = 1_000_000;
    const rooms = createRooms({ now: () => now });
    const { id } = rooms.create();
    const a = rooms.join(id);
    const b = rooms.join(id);
    expect(rooms.join(id, b.peer)).toMatchObject({ peer: b.peer, others: 1 });

    now += GONE_MS + 1;
    rooms.send(id, a.peer, 'still here');
    rooms.sweep();
    expect(await rooms.poll(id, a.peer, 1)).toEqual([{ seq: 2, type: 'left' }]);
    expect(rooms.join(id).others).toBe(1);
  });

  it('lets only the right password in, and locks the link after too many wrong ones', () => {
    const rooms = createRooms();
    const { id } = rooms.create('right');
    const a = rooms.join(id, undefined, 'right');
    expect(() => rooms.join(id)).toThrow(expect.objectContaining({ code: 'wrong_password' }));
    // A wrong one doesn't take a place, even with someone's token.
    expect(() => rooms.join(id, a.peer, 'wrong')).toThrow(
      expect.objectContaining({ code: 'wrong_password' }),
    );
    expect(rooms.join(id, undefined, 'right').others).toBe(1);
    for (let i = 1; i < MAX_WRONG; i += 1) expect(() => rooms.join(id, undefined, 'wrong')).toThrow();
    expect(() => rooms.join(id, undefined, 'right')).toThrow(
      expect.objectContaining({ code: 'link_locked' }),
    );
    // Those already in stay.
    rooms.send(id, a.peer, 'still here');
  });

  it('forgets a room after 24 hours', () => {
    let now = 1_000_000;
    const rooms = createRooms({ now: () => now });
    const { id } = rooms.create();
    now += LINK_TTL_MS;
    expect(() => rooms.join(id)).toThrow(expect.objectContaining({ code: 'link_expired' }));
    rooms.sweep();
    expect(rooms.size).toBe(0);
  });

  it('makes coturn logins that expire with the room', () => {
    const login = turnLogin(SECRET, 1_700_000_000_500);
    expect(login.username).toMatch(/^1700000000:[A-Za-z0-9_-]{8}$/);
    expect(login.credential).toBe(createHmac('sha1', SECRET).update(login.username).digest('base64'));
  });
});

describe('free-call routes', () => {
  let t: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    t = await createTestDatabase();
    ({ app } = await buildTestApp(t.db, {
      config: {
        TURN_URLS: 'turn:turn.example.org:3478?transport=udp',
        TURN_SECRET: SECRET,
        RATE_LIMIT_FREE_CALLS_PER_HOUR: '2',
      },
    }));
  });

  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const post = (url: string, payload: object = {}, cookie = '') =>
    app.inject({ method: 'POST', url, payload, headers: { origin: ORIGIN, cookie } });

  it('makes a link with an account, and anyone can join it', async () => {
    expect((await post('/api/talk')).json()).toMatchObject({ error: { code: 'not_logged_in' } });
    const { cookie } = await signedUp(app);
    const created = await post('/api/talk', {}, cookie);
    expect(created.statusCode).toBe(201);
    const { id } = created.json<{ id: string }>();

    const a = (await post(`/api/talk/${id}/join`)).json<{ peer: string; iceServers: unknown }>();
    expect(a.iceServers).toEqual([
      {
        urls: ['turn:turn.example.org:3478?transport=udp'],
        username: expect.stringMatching(/^\d+:/) as unknown,
        credential: expect.any(String) as unknown,
      },
    ]);
    const b = (await post(`/api/talk/${id}/join`)).json<{ peer: string; others: number }>();
    expect(b.others).toBe(1);
    expect((await post(`/api/talk/${id}/send`, { peer: b.peer, data: 'sealed' })).statusCode).toBe(204);
    expect((await post(`/api/talk/${id}/poll`, { peer: a.peer, after: 0 })).json()).toEqual({
      events: [
        { seq: 1, type: 'joined' },
        { seq: 2, type: 'signal', data: 'sealed' },
      ],
    });
    expect((await post(`/api/talk/${id}/leave`, { peer: b.peer })).statusCode).toBe(204);
    expect((await post(`/api/talk/AAAAAAAAAAAAAAAAAAAAAA/join`)).statusCode).toBe(404);
  });

  it('asks for the password of a protected link', async () => {
    const { cookie } = await signedUp(app);
    const proof = 'p'.repeat(43);
    const { id } = (await post('/api/talk', { proof }, cookie)).json<{ id: string }>();
    expect((await post(`/api/talk/${id}/join`)).json()).toMatchObject({ error: { code: 'wrong_password' } });
    expect((await post(`/api/talk/${id}/join`, { proof })).statusCode).toBe(200);
  });

  it('limits links per account, and refuses closed accounts', async () => {
    const one = await signedUp(app);
    const two = await signedUp(app);
    const make = async (cookie: string) => (await post('/api/talk', {}, cookie)).statusCode;
    expect([await make(one.cookie), await make(one.cookie), await make(one.cookie)]).toEqual([201, 201, 429]);
    expect(await make(two.cookie)).toBe(201);
    await t.db.update(accounts).set({ status: 'banned' }).where(eq(accounts.id, two.id));
    expect(await make(two.cookie)).toBe(403);
  });

  it('says free calls are on', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/config' })).json()).toMatchObject({
      freeCalls: true,
    });
  });
});

it('stops at once with someone waiting', async () => {
  const t = await createTestDatabase();
  const { app } = await buildTestApp(t.db, {
    config: { TURN_SECRET: SECRET, TURN_URLS: 'turn:example.org:3478' },
  });
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const { cookie } = await signedUp(app);
  const post = async <T>(path: string, body: object): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await response.json()) as T;
  };
  const { id } = await post<{ id: string }>('/api/talk', {});
  const joined = await post<{ peer: string }>(`/api/talk/${id}/join`, {});
  const waiting = post(`/api/talk/${id}/poll`, { peer: joined.peer });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const started = Date.now();
  await app.close();
  expect(Date.now() - started).toBeLessThan(2000);
  expect(await waiting).toEqual({ events: [] });
  await t.drop();
});

it('has no link routes unless free calls are on', async () => {
  const t = await createTestDatabase();
  const { app } = await buildTestApp(t.db);
  expect(
    (await app.inject({ method: 'POST', url: '/api/talk', headers: { origin: ORIGIN } })).statusCode,
  ).toBe(404);
  expect((await app.inject({ method: 'GET', url: '/api/config' })).json()).toMatchObject({
    freeCalls: false,
  });
  await app.close();
  await t.drop();
});
