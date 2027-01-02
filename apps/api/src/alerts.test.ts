import { afterEach, beforeEach, describe as suite, expect, it, vi } from 'vitest';
import { createAlerts, describe } from './alerts.ts';

const line = (fields: object): string => JSON.stringify({ level: 50, msg: 'could not dial', ...fields });

suite('describe', () => {
  it('says what failed, without ids, times or error text', () => {
    const text = describe(
      line({
        time: '2027-01-01T10:00:00.000Z',
        reqId: 'req-secret',
        callId: 'call-secret',
        err: {
          type: 'Error',
          message: 'secret text',
          stack: 'secret stack',
          cause: { code: 'ECONNREFUSED' },
        },
        req: { route: '/api/calls', id: 'req-secret' },
      }),
    );
    expect(text).toBe('could not dial (/api/calls; ECONNREFUSED)');
  });

  it('keeps what the operator needs to fix', () => {
    expect(describe(line({ err: { type: 'TelnyxError', message: 'Telnyx answered 403 (10039)' } }))).toBe(
      'could not dial (Telnyx answered 403 (10039))',
    );
    expect(describe(line({ problems: ['No profile.'] }))).toBe('could not dial (No profile.)');
  });

  it('ignores warnings and anything that isn’t a log line', () => {
    expect(describe(line({ level: 40 }))).toBeNull();
    expect(describe('not json')).toBeNull();
  });
});

suite('createAlerts', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const MINUTE = 60_000;

  it('groups repeats and sends at most once an hour', async () => {
    const sent: string[] = [];
    const alerts = createAlerts((text) => Promise.resolve(void sent.push(text)));
    alerts.onLine(line({}));
    alerts.onLine(line({}));
    alerts.onLine(line({ msg: 'job failed', job: 'vpn' }));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(sent).toEqual(['2x could not dial\n1x job failed (vpn)']);
    alerts.onLine(line({}));
    await vi.advanceTimersByTimeAsync(58 * MINUTE);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(sent[1]).toBe('1x could not dial');
    await vi.advanceTimersByTimeAsync(600 * MINUTE);
    expect(sent).toHaveLength(2);
  });

  it('tries again when the email fails', async () => {
    let down = true;
    const sent: string[] = [];
    const alerts = createAlerts((text) => {
      if (down) return Promise.reject(new Error('down'));
      sent.push(text);
      return Promise.resolve();
    });
    alerts.onLine(line({}));
    await vi.advanceTimersByTimeAsync(MINUTE);
    down = false;
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(sent).toEqual(['1x could not dial']);
  });

  it('sends what is waiting at shutdown, and never more than 21 lines', async () => {
    const sent: string[] = [];
    const alerts = createAlerts((text) => Promise.resolve(void sent.push(text)));
    for (let i = 0; i < 50; i += 1) alerts.onLine(line({ msg: `error ${i}` }));
    await alerts.flush();
    expect(sent[0]?.split('\n')).toHaveLength(21);
    expect(sent[0]).toContain('30x other errors');
  });
});
