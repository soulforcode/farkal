import { RELAYS } from '../config';
import { deriveSecret, fromBase64, toBase64 } from '../core/code';
import { Link } from './link';
import { Signal } from './nostr';

const RESEND = 3000;
const CONNECT_TIMEOUT = 30_000;
const randomId = () => toBase64(crypto.getRandomValues(new Uint8Array(12)));

interface SignalMessage {
  t: 'hello' | 'offer' | 'answer' | 'busy';
  from: string;
  to?: string;
  sid?: string;
  sdp?: string;
}

interface Attempt {
  peer: string;
  sid: string;
  link: Link;
  sdp: Promise<string>;
  answered: boolean;
}

/** Güncel sürümü paylaşan taraf: kodla gelen ilk kişiyi kabul eder, o ayrılınca yenisini bekler. */
export class Host {
  onLink: (link: Link) => void = () => {};
  onRelays: (open: number) => void = () => {};
  onAttempt: (state: 'connecting' | 'failed') => void = () => {};

  private id = randomId();
  private signal?: Signal;
  private closed = false;
  private attempt?: Attempt;
  private active?: Link;

  async start(code: string): Promise<void> {
    const secret = await deriveSecret(code);
    if (this.closed) return;
    this.signal = new Signal(secret, RELAYS);
    this.signal.onStatus = (n) => this.onRelays(n);
    this.signal.onMessage = (m) => void this.receive(m as SignalMessage);
  }

  private get busy(): boolean {
    return !!this.active && !this.active.closed;
  }

  private async receive(m: SignalMessage): Promise<void> {
    if (m.t === 'hello') {
      if (this.busy) return this.reply({ t: 'busy', to: m.from });
      if (this.attempt?.peer !== m.from || this.attempt.link.closed) this.begin(m.from);
      const a = this.attempt!;
      const sdp = await a.sdp;
      if (!a.answered && this.attempt === a) this.reply({ t: 'offer', to: m.from, sid: a.sid, sdp });
    }
    if (m.t === 'answer' && m.to === this.id && m.sdp) {
      const a = this.attempt;
      if (!a || a.sid !== m.sid || a.answered) return;
      a.answered = true;
      await a.link.acceptAnswer(m.sdp).catch(() => this.onAttempt('failed'));
    }
  }

  private begin(peer: string): void {
    this.attempt?.link.bye();
    const link = new Link();
    const attempt: Attempt = { peer, sid: randomId(), link, sdp: link.createOffer(), answered: false };
    this.attempt = attempt;
    this.onAttempt('connecting');
    link.opened.then(
      () => this.adopt(link),
      () => {
        if (this.attempt === attempt && !this.busy && !this.closed) this.onAttempt('failed');
      },
    );
  }

  /** Bağlantı kurulunca (kodla veya elle) çağrılır. */
  adopt(link: Link): void {
    if (this.closed || this.busy) return link.bye();
    this.active = link;
    this.onLink(link);
  }

  private reply(m: Omit<SignalMessage, 'from'>): void {
    void this.signal?.send({ ...m, from: this.id });
  }

  close(): void {
    this.closed = true;
    this.signal?.close();
    this.attempt?.link.bye();
    this.active?.bye();
  }
}

export type JoinState = 'searching' | 'not-found' | 'busy' | 'connecting';

/** İndiren taraf: karşı tarafı bulana kadar seslenir, sonra doğrudan bağlanır. */
export async function join(
  code: string,
  signal: AbortSignal,
  onState: (s: JoinState) => void,
  onRelays: (open: number) => void,
): Promise<Link> {
  const id = randomId();
  onState('searching');
  const secret = await deriveSecret(code);
  signal.throwIfAborted();
  const channel = new Signal(secret, RELAYS);

  let link: Link | undefined;
  const timers: ReturnType<typeof setTimeout>[] = [];
  try {
    return await new Promise<Link>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      const hello = () => {
        if (!link) void channel.send({ t: 'hello', from: id });
      };
      channel.onStatus = (n) => {
        onRelays(n);
        hello();
      };
      timers.push(setInterval(hello, RESEND));
      timers.push(setTimeout(() => !link && onState('not-found'), 15_000));

      channel.onMessage = async (raw) => {
        const m = raw as SignalMessage;
        if (m.to !== id || link) return;
        if (m.t === 'busy') return onState('busy');
        if (m.t !== 'offer' || !m.sdp) return;
        onState('connecting');
        const l = (link = new Link());
        l.opened.then(() => resolve(l), reject);
        timers.push(setTimeout(() => reject(new Error('doğrudan bağlantı kurulamadı')), CONNECT_TIMEOUT));
        try {
          const sdp = await l.createAnswer(m.sdp);
          const answer = () => void channel.send({ t: 'answer', from: id, to: m.from, sid: m.sid, sdp });
          answer();
          timers.push(setInterval(answer, RESEND));
        } catch (e) {
          reject(e);
        }
      };
    });
  } catch (e) {
    link?.bye();
    throw e;
  } finally {
    timers.forEach(clearTimeout);
    channel.close();
  }
}

// --- Elle eşleşme: aktarıcı hiç kullanılmaz, iki metin sohbetle taşınır. ---

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function packText(kind: 'invite' | 'reply', sdp: string): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(sdp), new CompressionStream('deflate-raw'));
  return `farkal-${kind}:${toBase64(packed)}`;
}

export async function unpackText(kind: 'invite' | 'reply', text: string): Promise<string> {
  const compact = text.replace(/\s/g, '');
  const prefix = `farkal-${kind}:`;
  if (!compact.startsWith(prefix) || compact.length > 20_000) throw new Error('metin eksik veya yanlış');
  const bytes = fromBase64(compact.slice(prefix.length));
  return new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw')));
}
