import type { FastifyInstance } from 'fastify';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Config } from '../../config.ts';
import type { Db } from '../../db/client.ts';
import { HttpError, parseWith } from '../../http/errors.ts';
import { createBucketKeys } from '../../http/rate-limit.ts';
import { sessionToken } from '../../http/session.ts';
import type { Altcha } from '../auth/altcha.ts';
import { findSession } from '../auth/sessions.ts';
import type { SupportMailer } from './mailer.ts';

const Body = z.object({
  altcha: z.string().max(8192),
  message: z.string().trim().min(1, 'Write a message first.').max(5000, 'Keep it under 5,000 characters.'),
  email: z.email('That email address doesn’t look right.').max(254).optional(),
  includeAccount: z.boolean().default(false),
});

// No 0/O or 1/I: people read it out and type it.
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newReference = (): string =>
  Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

const DAY_MS = 24 * 60 * 60_000;

export function registerSupportRoutes(
  app: FastifyInstance,
  deps: { config: Config; db: Db; altcha: Altcha; mailer: SupportMailer | null },
): void {
  const { config, db, altcha, mailer } = deps;
  if (!mailer) return;
  const buckets = createBucketKeys();
  // For everyone together, so a flood can't bury the inbox or use up the email service's allowance.
  let day = { start: Date.now(), count: 0, onion: 0 };

  app.post(
    '/api/support',
    {
      preValidation: async (request) => {
        const { altcha: payload } = parseWith(Body.pick({ altcha: true }), request.body);
        if (!(await altcha.verify(payload))) {
          throw new HttpError(
            400,
            'altcha_failed',
            'The anti-bot check failed or expired. Please try again.',
          );
        }
      },
      config: {
        rateLimit: {
          hook: 'preHandler' as const,
          max: config.RATE_LIMIT_SUPPORT_PER_HOUR,
          timeWindow: '1 hour',
          keyGenerator: buckets.keyGenerator,
          // Onion visitors all share Tor's address; the daily limit still covers them.
          allowList: (_request: unknown, key: string): boolean => buckets.isOnion(key),
        },
      },
    },
    async (request, reply) => {
      const body = parseWith(Body, request.body);
      const token = body.includeAccount ? sessionToken(request) : undefined;
      const session = token ? await findSession(db, token) : null;
      if (body.includeAccount && !session) {
        throw new HttpError(
          401,
          'not_logged_in',
          'You’re logged out. Log in again, or send it without your account.',
        );
      }
      if (Date.now() - day.start >= DAY_MS) day = { start: Date.now(), count: 0, onion: 0 };
      // Nothing else limits onion visitors: half stays free for everyone else.
      const onion = buckets.isOnion(buckets.keyGenerator(request));
      if (
        day.count >= config.SUPPORT_MAX_PER_DAY ||
        (onion && day.onion >= Math.ceil(config.SUPPORT_MAX_PER_DAY / 2))
      ) {
        throw new HttpError(429, 'support_full', 'Support is full today. Please try again tomorrow.');
      }
      day.count += 1;
      if (onion) day.onion += 1;
      const reference = newReference();
      try {
        await mailer.send({
          reference,
          message: body.message,
          email: body.email,
          accountId: session?.accountId,
        });
      } catch (err) {
        // Only the codes: a mail server's answer can quote addresses.
        const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
        request.log.error(
          {
            mail: `${typeof code === 'string' ? code : '?'} ${typeof responseCode === 'number' ? responseCode : ''}`,
          },
          'support message not sent',
        );
        throw new HttpError(
          502,
          'support_failed',
          'Your message wasn’t sent. Please try again in a few minutes.',
        );
      }
      return reply.code(201).send({ reference });
    },
  );
}
