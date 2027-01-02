import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'wouter';
import { AlertIcon } from '../components/icons.tsx';
import { Loading, PageTitle } from '../components/layout.tsx';
import {
  CreateLink,
  isDenied,
  LinkBox,
  problemText,
  RoomGate,
  type Entry,
} from '../components/room-link.tsx';
import { microphoneText } from '../lib/calls.ts';
import { duration } from '../lib/format.ts';
import { enterRoom, type RoomLink } from '../lib/room.ts';
import { useSite } from '../lib/site.tsx';
import { harden, hasRelay, sealer, type Access, type TalkEvent } from '../lib/talk.ts';

type Phase = 'ready' | 'joining' | 'waiting' | 'connecting' | 'talking' | 'ended' | 'failed';

interface Ui {
  phase(next: Phase, note?: string): void;
  audio(stream: MediaStream | null): void;
  denied: (message: string) => void;
}

interface Call {
  mute(on: boolean): void;
  end(): void;
}

const NO_RELAY =
  'Couldn’t reach our relay server. Your network may block calls: try another network or VPN server.';
const NO_CONNECTION = 'The call couldn’t connect. Try another network or VPN server.';

const MAX_RETRIES = 3;

const canTalk = (): boolean =>
  typeof RTCPeerConnection !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';

class RelayError extends Error {}

/** The full description once the relay addresses are in it (no trickling: one message each way). */
function gathered(pc: RTCPeerConnection): Promise<string> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      const sdp = pc.localDescription?.sdp ?? '';
      if (hasRelay(sdp)) resolve(harden(sdp));
      else reject(new RelayError());
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, 6000);
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });
}

// Whoever joins second makes the offer. Audio goes only through the relay, so neither browser learns
// the other's IP address.
async function joinCall(id: string, { key, proof }: Access, ui: Ui): Promise<Call | null> {
  const box = await sealer(key, id);
  let mic: MediaStream;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    ui.phase('failed', microphoneText(err));
    return null;
  }
  const stopMic = () => {
    for (const track of mic.getTracks()) track.stop();
  };
  let room: RoomLink;
  try {
    room = await enterRoom(id, box, proof);
  } catch (err) {
    stopMic();
    if (isDenied(err)) ui.denied(err.message);
    ui.phase('failed', problemText(err));
    return null;
  }
  let pc: RTCPeerConnection | null = null;
  let live = true;
  let retries = 0;

  const failed = (err: unknown) => {
    if (live) ui.phase('failed', err instanceof RelayError ? NO_RELAY : problemText(err));
  };

  const connection = (offering: boolean): RTCPeerConnection => {
    pc?.close();
    const next = new RTCPeerConnection({ iceServers: room.iceServers(), iceTransportPolicy: 'relay' });
    for (const track of mic.getTracks()) next.addTrack(track, mic);
    next.ontrack = (event) => ui.audio(event.streams[0] ?? new MediaStream([event.track]));
    next.onconnectionstatechange = () => {
      if (pc !== next || !live) return;
      if (next.connectionState === 'connected') {
        retries = 0;
        ui.phase('talking');
      } else if (next.connectionState === 'disconnected') ui.phase('connecting');
      else if (next.connectionState === 'failed') {
        // A changed network or a restarted relay: whoever offered offers again.
        if (offering && retries < MAX_RETRIES) {
          retries += 1;
          offer().catch(failed);
        } else ui.phase('failed', NO_CONNECTION);
      }
    };
    pc = next;
    return next;
  };

  const offer = async () => {
    ui.phase('connecting');
    const next = connection(true);
    await next.setLocalDescription(await next.createOffer());
    const sdp = await gathered(next);
    if (pc === next) await room.send({ type: 'offer', sdp });
  };

  const handle = async (event: TalkEvent) => {
    if (event.type === 'joined') return ui.phase('connecting');
    if (event.type === 'left') {
      pc?.close();
      pc = null;
      ui.audio(null);
      return ui.phase('waiting', 'The other person left.');
    }
    const signal = await box.open(event.data);
    if (signal?.type === 'offer') {
      ui.phase('connecting');
      const next = connection(false);
      await next.setRemoteDescription({ type: 'offer', sdp: harden(signal.sdp) });
      await next.setLocalDescription(await next.createAnswer());
      const sdp = await gathered(next);
      if (pc === next) await room.send({ type: 'answer', sdp });
    } else if (signal?.type === 'answer' && pc?.signalingState === 'have-local-offer') {
      await pc.setRemoteDescription({ type: 'answer', sdp: harden(signal.sdp) });
    }
  };

  room.listen({
    entered: (others) => (others > 0 ? offer() : ui.phase('waiting')),
    event: handle,
    failed,
    lost(err) {
      // A call in progress carries on without the room.
      if (pc?.connectionState !== 'connected') failed(err);
    },
  });
  return {
    mute(on) {
      for (const track of mic.getAudioTracks()) track.enabled = !on;
    },
    end() {
      if (!live) return;
      live = false;
      room.leave();
      pc?.close();
      pc = null;
      stopMic();
      ui.audio(null);
    },
  };
}

function useFreeCall(id: string, entry: Entry, play: (stream: MediaStream | null) => void) {
  // Kept from the first render: the gate makes a new one each time.
  const [{ key, proof, denied }] = useState(entry);
  const [phase, setPhase] = useState<Phase>('ready');
  const [note, setNote] = useState<string | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const call = useRef<Call | null>(null);
  const busy = useRef(false);
  const gone = useRef(false);

  const ui: Ui = useMemo(
    () => ({
      phase(next, text) {
        setPhase(next);
        setNote(text ?? null);
        if (next === 'talking') setSince((s) => s ?? Date.now());
        else if (next === 'waiting' || next === 'failed') setSince(null);
      },
      audio: play,
      denied,
    }),
    [play, denied],
  );

  const end = useCallback(() => {
    call.current?.end();
    call.current = null;
  }, []);

  const join = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    end();
    setMuted(false);
    setSince(null);
    setEndedAt(null);
    ui.phase('joining');
    const joined = await joinCall(id, { key, proof }, ui);
    busy.current = false;
    if (gone.current) joined?.end();
    else call.current = joined;
  }, [id, key, proof, ui, end]);

  const hangup = useCallback(() => {
    end();
    setEndedAt(Date.now());
    ui.phase('ended');
  }, [end, ui]);

  const toggleMute = () => {
    call.current?.mute(!muted);
    setMuted(!muted);
  };

  useEffect(() => {
    gone.current = false;
    // Browsers can bring a page back as it was: it must not still say Connected.
    const leave = () => {
      if (call.current) hangup();
    };
    window.addEventListener('pagehide', leave);
    return () => {
      gone.current = true;
      window.removeEventListener('pagehide', leave);
      end();
    };
  }, [end, hangup]);

  return { phase, note, since, endedAt, muted, join, hangup, toggleMute };
}

function useClock(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

const STATUS: Record<Phase, string> = {
  ready: 'You’re invited to a free call',
  joining: 'Joining…',
  waiting: 'Waiting for the other person…',
  connecting: 'Connecting…',
  talking: 'Connected',
  ended: 'Call ended',
  failed: 'The call stopped',
};

function Room({ id, entry }: { id: string; entry: Entry }) {
  const audio = useRef<HTMLAudioElement>(null);
  const play = useCallback((stream: MediaStream | null) => {
    if (audio.current) audio.current.srcObject = stream;
  }, []);
  const call = useFreeCall(id, entry, play);
  const [autoJoin] = useState(entry.auto);
  const now = useClock(call.phase === 'talking');
  const { join } = call;
  useEffect(() => {
    if (autoJoin) void join();
  }, [autoJoin, join]);

  const { phase, since } = call;
  const inCall = phase === 'waiting' || phase === 'connecting' || phase === 'talking';
  const talked = since ? Math.max(0, Math.floor(((call.endedAt ?? now) - since) / 1000)) : 0;
  return (
    <>
      <section className="panel mx-auto grid max-w-lg gap-6 p-6 text-center sm:p-8" aria-label="Free call">
        <div className="grid gap-2">
          <p className="text-[1.4rem] font-bold text-accent" aria-live="polite">
            {STATUS[phase]}
          </p>
          {call.note && phase !== 'failed' ? <p className="text-muted">{call.note}</p> : null}
          {phase === 'talking' || (phase === 'ended' && since) ? (
            <p
              className="figures text-[2.75rem] leading-none font-bold"
              aria-label={`Talk time ${duration(talked)}`}
            >
              {duration(talked)}
            </p>
          ) : null}
        </div>

        {phase === 'failed' && call.note ? (
          <p className="flex gap-2.5 text-left text-alarm" role="alert">
            <AlertIcon className="mt-1 shrink-0" />
            <span>{call.note}</span>
          </p>
        ) : null}

        {phase === 'waiting' ? <LinkBox /> : null}

        <div className="flex flex-wrap justify-center gap-3">
          {phase === 'ready' || phase === 'ended' || phase === 'failed' ? (
            <button type="button" className="btn btn-primary min-w-36" onClick={() => void join()}>
              {phase === 'ready' ? 'Join call' : phase === 'ended' ? 'Join again' : 'Try again'}
            </button>
          ) : null}
          {phase === 'talking' ? (
            <button
              type="button"
              className="btn btn-quiet"
              aria-pressed={call.muted}
              onClick={call.toggleMute}
            >
              {call.muted ? 'Unmute' : 'Mute'}
            </button>
          ) : null}
          {inCall ? (
            <button type="button" className="btn btn-danger" onClick={call.hangup}>
              Hang up
            </button>
          ) : null}
        </div>
        {phase === 'ready' ? (
          <p className="text-sm text-muted">Your browser will ask for the microphone.</p>
        ) : null}

        <p className="border-t border-line pt-5 text-sm text-muted">
          End-to-end encrypted. Neither of you sees the other’s IP address.{' '}
          <Link href="/privacy">Privacy</Link>
        </p>
      </section>
      {/* The other person's voice plays here. */}
      <audio ref={audio} autoPlay />
    </>
  );
}

function Start() {
  return (
    <>
      <PageTitle lead="Browser to browser, with a link.">Free calls</PageTitle>
      <div className="panel grid max-w-xl gap-5 p-5 sm:p-6">
        <ul className="grid list-disc gap-1.5 pl-5">
          <li>End-to-end encrypted.</li>
          <li>Neither of you sees the other’s IP address.</li>
          <li>No call history. The link works for 24 hours.</li>
          <li>Add a password so the link alone isn’t enough.</li>
        </ul>
        <CreateLink />
      </div>
      <p className="mt-6 text-muted">
        To call a phone number, <Link href="/call">make a call</Link>.
      </p>
    </>
  );
}

export default function Talk() {
  const site = useSite();
  const { id } = useParams<{ id?: string }>();
  if (!site.loaded) return <Loading />;
  const stop = (text: string) => (
    <>
      <PageTitle>{id ? 'Free call' : 'Free calls'}</PageTitle>
      <p className="panel max-w-xl p-6">{text}</p>
    </>
  );
  if (!site.freeCalls) return stop('Free calls aren’t set up on this server.');
  if (!canTalk()) {
    return stop(
      'This browser can’t make calls: WebRTC is off or missing. Tor Browser can’t make calls; use a regular browser.',
    );
  }
  if (!id) return <Start />;
  return (
    <>
      <PageTitle>Free call</PageTitle>
      <RoomGate key={id} id={id}>
        {(entry) => <Room id={id} entry={entry} />}
      </RoomGate>
    </>
  );
}
