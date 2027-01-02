// Free calls: what the two browsers send each other is sealed with a key from the link's
// #fragment, which browsers never send. The server passes them along but can't read or change them,
// so a call's own encryption keys stay between the two browsers.

export interface Signal {
  type: 'offer' | 'answer';
  sdp: string;
}

export type TalkEvent =
  | { seq: number; type: 'joined' }
  | { seq: number; type: 'left' }
  | { seq: number; type: 'signal'; data: string };

export interface Joined {
  peer: string;
  others: number;
  expiresAt: string;
  iceServers: RTCIceServer[];
}

export const toBase64url = (bytes: Uint8Array): string => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const fromBase64url = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const newSecret = (): string => toBase64url(crypto.getRandomValues(new Uint8Array(16)));

/** The link's #fragment: its key, after a "p" if it also needs a password. */
export const fragment = (secret: string, locked: boolean): string => `#${locked ? 'p' : ''}${secret}`;

export function parseFragment(hash: string): { secret: string; locked: boolean } | null {
  const match = /^#(p?)([A-Za-z0-9_-]{22})$/.exec(hash);
  return match?.[2] ? { secret: match[2], locked: match[1] === 'p' } : null;
}

/** What gets into a room: the key for its messages and, with a password, the proof for the server. */
export interface Access {
  key: string;
  proof?: string;
}

/**
 * Mixes the password into the link's key. The server gets only the proof: without the link's random
 * key it can't test guesses, and with the link alone every guess has to go past the server.
 */
export async function unlock(secret: string, password: string): Promise<Required<Access>> {
  const bytes = new TextEncoder().encode(password.normalize('NFKC').trim());
  const typed = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits']);
  const slow = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64url(secret), iterations: 600_000 },
    typed,
    256,
  );
  const base = await crypto.subtle.importKey('raw', slow, 'HKDF', false, ['deriveBits']);
  const derive = async (use: string) => {
    const info = new TextEncoder().encode(use);
    const params = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info };
    return toBase64url(new Uint8Array(await crypto.subtle.deriveBits(params, base, 256)));
  };
  return { key: await derive('voko-link-key'), proof: await derive('voko-link-proof') };
}

const FIELDS: Record<string, string[]> = {
  offer: ['sdp'],
  answer: ['sdp'],
  init: ['hs', 'commit'],
  reply: ['hs', 'i', 'e'],
  reveal: ['hs', 'i', 'e'],
  refuse: ['hs'],
  msg: ['hs', 'n', 'body'],
};

function isSignal(value: unknown): value is Signal {
  if (typeof value !== 'object' || value === null) return false;
  const signal = value as Record<string, unknown>;
  const fields = typeof signal.type === 'string' ? FIELDS[signal.type] : undefined;
  return fields !== undefined && fields.every((field) => typeof signal[field] === 'string');
}

export type Sealer = Awaited<ReturnType<typeof sealer>>;

/** AES-GCM with the link's key, bound to its room. */
export async function sealer(secret: string, room: string) {
  const key = await crypto.subtle.importKey('raw', fromBase64url(secret), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  const additionalData = new TextEncoder().encode(room);
  return {
    async seal(signal: Signal): Promise<string> {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plain = new TextEncoder().encode(JSON.stringify(signal));
      const sealed = new Uint8Array(
        await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, plain),
      );
      const out = new Uint8Array(iv.length + sealed.length);
      out.set(iv);
      out.set(sealed, iv.length);
      return toBase64url(out);
    },
    /** null for anything not sealed with this key for this room. */
    async open(data: string): Promise<Signal | null> {
      try {
        const bytes = fromBase64url(data);
        const plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData },
          key,
          bytes.slice(12),
        );
        const value: unknown = JSON.parse(new TextDecoder().decode(plain));
        return isSignal(value) ? value : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * Closes what encrypted audio still gives away, in the descriptions we send and receive:
 * - packet sizes that follow the speech: a constant bitrate makes them all equal (RFC 6562, RFC 7587)
 * - the loudness of each packet, which travels unencrypted beside the audio (RFC 6464)
 * - a relay candidate's related address, which can be the sender's own IP address
 */
export function harden(sdp: string): string {
  const opus = /^a=rtpmap:(\d+) opus\//im.exec(sdp)?.[1];
  const quiet = sdp
    .replace(/^a=extmap:\S+ urn:ietf:params:rtp-hdrext:(?:ssrc|csrc)-audio-level.*(?:\r?\n|$)/gm, '')
    .replace(/ raddr \S+ rport \d+/g, ' raddr 0.0.0.0 rport 0');
  return opus
    ? quiet.replace(new RegExp(`^a=fmtp:${opus} (?!.*\\bcbr=1).*?(?=\\r?$)`, 'm'), '$&;cbr=1')
    : quiet;
}

/** The relay hides each side's IP address; without a relay candidate the call can't connect. */
export const hasRelay = (sdp: string): boolean => / typ relay /.test(sdp);
