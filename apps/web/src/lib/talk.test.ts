import { describe, expect, it } from 'vitest';
import { fragment, harden, hasRelay, newSecret, parseFragment, sealer, unlock } from './talk.ts';

describe('free-call sealing', () => {
  it('opens only what was sealed with the same key for the same room', async () => {
    const secret = newSecret();
    const box = await sealer(secret, 'room-1');
    const sealed = await box.seal({ type: 'offer', sdp: 'v=0' });
    expect(sealed).not.toContain('v=0');
    expect(await box.open(sealed)).toEqual({ type: 'offer', sdp: 'v=0' });

    expect(await (await sealer(newSecret(), 'room-1')).open(sealed)).toBeNull();
    expect(await (await sealer(secret, 'room-2')).open(sealed)).toBeNull();
    const flipped = `${sealed.slice(0, -2)}${sealed.at(-2) === 'A' ? 'B' : 'A'}${sealed.slice(-1)}`;
    expect(await box.open(flipped)).toBeNull();
    expect(await box.open('not sealed')).toBeNull();
  });

  it('removes what gives away speech or an IP address', () => {
    const sdp = [
      'a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level',
      'a=extmap:4 urn:ietf:params:rtp-hdrext:sdes:mid',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1',
      'a=rtpmap:63 red/48000/2',
      'a=fmtp:63 111/111',
      'a=candidate:1 1 udp 2 10.0.0.2 49160 typ relay raddr 203.0.113.9 rport 5000 generation 0',
      '',
    ].join('\r\n');
    const safe = harden(sdp);
    expect(safe).toBe(
      [
        'a=extmap:4 urn:ietf:params:rtp-hdrext:sdes:mid',
        'a=rtpmap:111 opus/48000/2',
        'a=fmtp:111 minptime=10;useinbandfec=1;cbr=1',
        'a=rtpmap:63 red/48000/2',
        'a=fmtp:63 111/111',
        'a=candidate:1 1 udp 2 10.0.0.2 49160 typ relay raddr 0.0.0.0 rport 0 generation 0',
        '',
      ].join('\r\n'),
    );
    expect(harden(safe)).toBe(safe);
  });

  it('checks for a relay candidate', () => {
    expect(hasRelay('a=candidate:1 1 udp 2 192.0.2.2 49160 typ relay raddr 0.0.0.0')).toBe(true);
    expect(hasRelay('a=candidate:1 1 udp 2 192.168.1.5 5000 typ host')).toBe(false);
  });

  it('marks links that need a password', () => {
    const secret = newSecret();
    expect(parseFragment(fragment(secret, false))).toEqual({ secret, locked: false });
    expect(parseFragment(fragment(secret, true))).toEqual({ secret, locked: true });
    expect(parseFragment('#short')).toBeNull();
  });

  it('opens a protected link only with its password', async () => {
    const secret = newSecret();
    const right = await unlock(secret, 'correct horse');
    expect(await unlock(secret, ' correct horse ')).toEqual(right);
    expect(right.proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(right.proof).not.toBe(right.key);
    const wrong = await unlock(secret, 'wrong');
    expect(wrong.proof).not.toBe(right.proof);
    expect((await unlock(newSecret(), 'correct horse')).proof).not.toBe(right.proof);
    const sealed = await (await sealer(right.key, 'room')).seal({ type: 'offer', sdp: 'v=0' });
    expect(await (await sealer(wrong.key, 'room')).open(sealed)).toBeNull();
    expect(await (await sealer(secret, 'room')).open(sealed)).toBeNull();
  });
});
