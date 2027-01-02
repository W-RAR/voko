import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config.ts';
import type { Db } from '../../db/client.ts';
import { accounts } from '../../db/schema.ts';
import { HttpError, parseWith } from '../../http/errors.ts';
import { createBucketKeys } from '../../http/rate-limit.ts';
import { requireSession, sessionOf } from '../../http/session.ts';
import { createRooms, turnLogin } from './rooms.ts';

const Token = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
const Params = z.object({ id: Token });
const Proof = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Create = z.object({ proof: Proof.optional() });
const Join = z.object({ peer: Token.optional(), proof: Proof.optional() });
const Peer = z.object({ peer: Token });
const Poll = Peer.extend({ after: z.number().int().min(0).default(0) });
const Send = Peer.extend({ data: z.string().min(1).max(20_000) });

export const freeCallsOn = (config: Config): boolean =>
  config.TURN_SECRET !== undefined && config.TURN_URLS.length > 0;

export function registerTalkRoutes(app: FastifyInstance, deps: { config: Config; db: Db }): void {
  const { config, db } = deps;
  const secret = config.TURN_SECRET;
  if (!freeCallsOn(config)) return;
  const rooms = createRooms();
  const sweeper = setInterval(() => rooms.sweep(), 10_000);
  sweeper.unref();
  // Waiting polls, and the connections they keep open, would hold up a restart.
  let closing = false;
  app.addHook('preClose', (done) => {
    closing = true;
    clearInterval(sweeper);
    rooms.wakeAll();
    done();
  });

  const buckets = createBucketKeys();
  // Onion visitors all share Tor's address, so they aren't counted; links take an account.
  const limit = (max: number, timeWindow: string) => ({
    rateLimit: {
      hook: 'preHandler' as const,
      max,
      timeWindow,
      keyGenerator: buckets.keyGenerator,
      allowList: (_request: unknown, key: string): boolean => buckets.isOnion(key),
    },
  });
  const room = (request: FastifyRequest): string => parseWith(Params, request.params).id;

  // Making a link takes an account; joining one doesn't. Counted per account only, in memory, and
  // the room never knows who made it.
  const attempts = app.createRateLimit({
    max: config.RATE_LIMIT_FREE_CALLS_PER_HOUR,
    timeWindow: '1 hour',
    keyGenerator: (request) => `account:${sessionOf(request).accountId}`,
  });
  app.post('/api/talk', { preHandler: requireSession(db) }, async (request, reply) => {
    const { proof } = parseWith(Create, request.body ?? {});
    const [account] = await db
      .select({ status: accounts.status })
      .from(accounts)
      .where(eq(accounts.id, sessionOf(request).accountId));
    if (account?.status === 'banned') {
      throw new HttpError(403, 'account_banned', 'This account has been closed.');
    }
    const result = await attempts(request);
    if (!result.isAllowed && result.isExceeded) {
      const minutes = Math.max(1, Math.ceil(result.ttlInSeconds / 60));
      throw new HttpError(429, 'rate_limited', `Too many links. Try again in ${minutes} minutes.`);
    }
    return reply.code(201).send(rooms.create(proof));
  });

  app.post('/api/talk/:id/join', { config: limit(60, '1 minute') }, (request) => {
    const { peer, proof } = parseWith(Join, request.body ?? {});
    const joined = rooms.join(room(request), peer, proof);
    return {
      peer: joined.peer,
      others: joined.others,
      expiresAt: new Date(joined.expiresAt).toISOString(),
      iceServers: secret ? [{ urls: config.TURN_URLS, ...turnLogin(secret, joined.expiresAt) }] : [],
    };
  });

  app.post('/api/talk/:id/poll', { config: limit(300, '1 minute') }, async (request, reply) => {
    const { peer, after } = parseWith(Poll, request.body);
    const events = await rooms.poll(room(request), peer, after);
    if (closing) reply.header('connection', 'close');
    return { events };
  });

  app.post('/api/talk/:id/send', { config: limit(120, '1 minute') }, (request, reply) => {
    const { peer, data } = parseWith(Send, request.body);
    rooms.send(room(request), peer, data);
    return reply.code(204).send();
  });

  app.post('/api/talk/:id/leave', { config: limit(120, '1 minute') }, (request, reply) => {
    rooms.leave(room(request), parseWith(Peer, request.body).peer);
    return reply.code(204).send();
  });
}
