import { generatePhrase } from '@app/shared/passphrase';
import type { FastifyInstance } from 'fastify';
import type { SendMailOptions } from 'nodemailer';
import { decrypt, generateKey, readMessage, readPrivateKey } from 'openpgp';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, ORIGIN, sessionCookie, solveAltcha } from '../../../test/app.ts';
import { testConfig } from '../../../test/config.ts';
import { createTestDatabase, type TestDatabase } from '../../../test/db.ts';
import { createSupportMailer, type SupportMessage } from './mailer.ts';

const SMTP = {
  SUPPORT_TO: 'owner@example.org',
  SMTP_HOST: 'smtp.example.org',
  SMTP_USER: 'support@example.org',
  SMTP_PASSWORD: 'x',
};

describe('support email', () => {
  const sending = async (settings: Record<string, string>) => {
    const mails: SendMailOptions[] = [];
    const mailer = await createSupportMailer(testConfig({ ...SMTP, ...settings }), (mail) => {
      mails.push(mail);
      return Promise.resolve();
    });
    await mailer?.send({ reference: 'ABC234', message: 'help me', email: 'me@example.net' });
    return mails;
  };

  it('puts everything personal inside the encrypted text', async () => {
    const { privateKey, publicKey } = await generateKey({ userIDs: [{ email: 'owner@example.org' }] });
    const [mail] = await sending({ SUPPORT_PGP_KEY: Buffer.from(publicKey).toString('base64') });
    expect(JSON.stringify(mail)).not.toMatch(/help me|me@example\.net/);
    expect(mail).toMatchObject({ to: 'owner@example.org', subject: 'Voko support ABC234' });
    const { data } = (await decrypt({
      message: await readMessage({ armoredMessage: mail?.text as string }),
      decryptionKeys: await readPrivateKey({ armoredKey: privateKey }),
    })) as { data: string };
    expect(data).toBe('Reference: ABC234\nReply to: me@example.net\nAccount: not given\n\nhelp me');
  });

  it('refuses a broken or private key instead of sending in the clear', async () => {
    const { privateKey } = await generateKey({ userIDs: [{ email: 'owner@example.org' }] });
    for (const key of ['nonsense', privateKey]) {
      await expect(sending({ SUPPORT_PGP_KEY: Buffer.from(key).toString('base64') })).rejects.toThrow(
        'SUPPORT_PGP_KEY',
      );
    }
  });

  it('needs the SMTP settings', () => {
    expect(() => testConfig({ SUPPORT_TO: 'owner@example.org' })).toThrow('SMTP_HOST');
  });
});

describe('POST /api/support', () => {
  let t: TestDatabase;
  let app: FastifyInstance;
  let sent: SupportMessage[] = [];
  let broken = false;
  const alerts: string[] = [];
  let log = '';

  beforeAll(async () => {
    t = await createTestDatabase();
    ({ app } = await buildTestApp(t.db, {
      config: { ...SMTP, RATE_LIMIT_SUPPORT_PER_HOUR: '4', SUPPORT_MAX_PER_DAY: '8', LOG_LEVEL: 'info' },
      logStream: new Writable({
        write(chunk: Buffer, _encoding, done) {
          log += chunk.toString();
          done();
        },
      }),
      support: {
        alert(text) {
          alerts.push(text);
          return Promise.resolve();
        },
        send(message) {
          if (broken) {
            return Promise.reject(
              Object.assign(new Error('550 me@example.net rejected'), {
                code: 'EENVELOPE',
                responseCode: 550,
              }),
            );
          }
          sent.push(message);
          return Promise.resolve();
        },
      },
    }));
  });
  beforeEach(() => {
    sent = [];
    broken = false;
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  const post = async (body: object, ip: string, cookie = '', onion = false) =>
    app.inject({
      method: 'POST',
      url: '/api/support',
      remoteAddress: ip,
      headers: { origin: ORIGIN, cookie, ...(onion ? { 'x-onion-request': '1' } : {}) },
      payload: { altcha: await solveAltcha(app), message: 'hello', ...body },
    });

  it('sends the message without the account unless asked', async () => {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      headers: { origin: ORIGIN },
      payload: { phrase: generatePhrase(), altcha: await solveAltcha(app) },
    });
    const cookie = sessionCookie(signup);
    const first = await post({}, '192.0.2.1', cookie);
    expect(first.statusCode).toBe(201);
    expect(first.json<{ reference: string }>().reference).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(sent[0]).toMatchObject({ message: 'hello', email: undefined, accountId: undefined });
    await post({ email: 'me@example.net', includeAccount: true }, '192.0.2.1', cookie);
    expect(sent[1]).toMatchObject({ email: 'me@example.net', accountId: signup.json<{ id: string }>().id });
    expect((await post({ includeAccount: true }, '192.0.2.1')).statusCode).toBe(401);
  });

  it('refuses bots, empty messages and bad addresses', async () => {
    expect((await post({ altcha: 'nope' }, '192.0.2.2')).json()).toMatchObject({
      error: { code: 'altcha_failed' },
    });
    expect((await post({ message: '  ' }, '192.0.2.2')).statusCode).toBe(400);
    expect((await post({ email: 'a@b.c\r\nBcc: x@y.z' }, '192.0.2.2')).statusCode).toBe(400);
    expect(sent).toEqual([]);
  });

  it('says so when the email fails, without logging who wrote', async () => {
    broken = true;
    expect((await post({ email: 'me@example.net' }, '192.0.2.3')).statusCode).toBe(502);
    expect(log).toContain('EENVELOPE 550');
    expect(log).not.toMatch(/me@example\.net|hello/);
  });

  it('limits each visitor, and everyone together', async () => {
    const codes = [];
    for (let i = 0; i < 5; i += 1) codes.push((await post({ message: ' ' }, '192.0.2.4')).statusCode);
    expect(codes).toEqual([400, 400, 400, 400, 429]);
    // Three counted above: two sent, one failed.
    // Onion visitors together get half of the day's 8, so they can't use it all up.
    const onion = [];
    for (let i = 0; i < 5; i += 1) onion.push((await post({}, '192.0.2.5', '', true)).statusCode);
    expect(onion).toEqual([201, 201, 201, 201, 429]);
    expect((await post({}, '192.0.2.6')).statusCode).toBe(201);
    expect((await post({}, '192.0.2.7')).json()).toMatchObject({ error: { code: 'support_full' } });
  });

  it('tells the operator about errors, without who or what', async () => {
    // The message that failed above.
    await app.close();
    expect(alerts.join()).toContain('support message not sent');
    expect(alerts.join()).not.toMatch(/me@example|hello|192\.0/);
  });
});
