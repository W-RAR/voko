// Emails the operator when something fails. An alert says what failed and how often. It leaves out
// times, call and account ids, and free-text error messages: those stay in the server's log.

const FIRST_MS = 60_000;
const EVERY_MS = 60 * 60_000;
const MAX_KINDS = 20;
const ERROR = 50;

interface LoggedError {
  type?: string;
  message?: string;
  code?: string;
  cause?: LoggedError;
}

interface LogLine {
  level?: number;
  msg?: string;
  err?: LoggedError;
  req?: { route?: string | null };
  provider?: string;
  job?: string;
  problems?: string[];
}

/** One log line in the words of an alert, or null if it isn't an error. */
export function describe(line: string): string | null {
  let entry: LogLine;
  try {
    entry = JSON.parse(line) as LogLine;
  } catch {
    return null;
  }
  if (!entry.level || entry.level < ERROR) return null;
  const { err } = entry;
  // Telnyx errors hold only a status and codes, which say what to fix.
  const reason = err?.type === 'TelnyxError' ? err.message : (err?.code ?? err?.cause?.code ?? err?.type);
  const details = [entry.req?.route, entry.provider, entry.job, reason, ...(entry.problems ?? [])];
  const known = details.filter((detail) => detail);
  return `${entry.msg ?? 'error'}${known.length ? ` (${known.join('; ')})` : ''}`;
}

export interface Alerts {
  onLine: (line: string) => void;
  /** Sends what is waiting, for shutdown. */
  flush: () => Promise<void>;
}

/** At most one email an hour, the first a minute after the first error. */
export function createAlerts(send: (text: string) => Promise<void>): Alerts {
  const waiting = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextAt = 0;

  const add = (kind: string, times: number): void => {
    const key = waiting.has(kind) || waiting.size < MAX_KINDS ? kind : 'other errors';
    waiting.set(key, (waiting.get(key) ?? 0) + times);
  };
  const schedule = (): void => {
    if (timer) return;
    timer = setTimeout(() => void flush(), Math.max(FIRST_MS, nextAt - Date.now()));
    timer.unref();
  };
  const flush = async (): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    if (!waiting.size) return;
    const batch = [...waiting];
    waiting.clear();
    nextAt = Date.now() + EVERY_MS;
    try {
      await send(batch.map(([kind, times]) => `${times}x ${kind}`).join('\n'));
    } catch {
      // Not logged: that would raise another alert. Goes out with the next one.
      for (const [kind, times] of batch) add(kind, times);
      schedule();
    }
  };

  return {
    onLine(line) {
      const kind = describe(line);
      if (kind === null) return;
      add(kind, 1);
      schedule();
    },
    flush,
  };
}
