import { ICE_SERVERS } from '../config';

const LOST_AFTER = 15_000;
const HIGH_WATER = 4 * 1024 * 1024;

export type CloseReason = 'bye' | 'lost';

export interface LinkHandlers {
  text(msg: Record<string, unknown>): void;
  binary(data: ArrayBuffer): void;
  close(reason: CloseReason): void;
  /** Bağlantı kısa süreliğine sustu (true) veya geri geldi (false). */
  weak(weak: boolean): void;
}

/** Aktarım katmanının bağlantıdan beklediği kadarı; testlerde sahtesi kullanılır. */
export interface Wire {
  readonly closed: boolean;
  attach(handlers: LinkHandlers): void;
  send(msg: object): void;
  sendBinary(data: ArrayBuffer): Promise<void>;
}

/** İki tarayıcı arasındaki tek ve sıralı WebRTC veri kanalı. */
export class Link implements Wire {
  readonly opened: Promise<void>;
  closed = false;

  private pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  private channel = this.pc.createDataChannel('farkal', { negotiated: true, id: 0 });
  /** Yalnızca vedalaşma için: dolu dosya kuyruğunun arkasında beklemez. */
  private farewell = this.pc.createDataChannel('veda', { negotiated: true, id: 1 });
  private handlers?: LinkHandlers;
  private early: (string | ArrayBuffer)[] = [];
  private lostTimer?: ReturnType<typeof setTimeout>;
  private wasOpen = false;
  private failOpen!: (e: Error) => void;

  /** @param patient Elle eşleşmede karşı yanıt geç gelir; ilk bağlantıdan önceki hata sayılmaz. */
  constructor(patient = false) {
    this.channel.binaryType = 'arraybuffer';
    this.channel.bufferedAmountLowThreshold = HIGH_WATER / 4;
    this.opened = new Promise((resolve, reject) => {
      this.failOpen = reject;
      this.channel.onopen = () => {
        this.wasOpen = true;
        resolve();
      };
    });
    this.opened.catch(() => {});
    this.channel.onmessage = (e) => (this.handlers ? this.dispatch(e.data) : this.early.push(e.data));
    this.channel.onclose = () => this.end('lost');
    this.farewell.onmessage = () => this.end('bye');
    this.pc.onconnectionstatechange = () => {
      const state = this.pc.connectionState;
      clearTimeout(this.lostTimer);
      if (state === 'connected') this.handlers?.weak(false);
      if (state === 'disconnected' && this.wasOpen) {
        this.handlers?.weak(true);
        this.lostTimer = setTimeout(() => this.end('lost'), LOST_AFTER);
      }
      if (state === 'failed' && (this.wasOpen || !patient)) this.end('lost');
    };
  }

  attach(handlers: LinkHandlers): void {
    this.handlers = handlers;
    for (const m of this.early.splice(0)) this.dispatch(m);
  }

  private dispatch(data: string | ArrayBuffer): void {
    if (this.closed) return;
    if (typeof data !== 'string') return this.handlers!.binary(data);
    let msg: unknown;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (typeof msg !== 'object' || msg === null) return;
    this.handlers!.text(msg as Record<string, unknown>);
  }

  send(msg: object): void {
    if (this.channel.readyState === 'open') this.channel.send(JSON.stringify(msg));
  }

  /** Gönderim kuyruğu dolunca boşalmasını bekler; böylece bellek şişmez. */
  async sendBinary(data: ArrayBuffer): Promise<void> {
    while (!this.closed && this.channel.bufferedAmount > HIGH_WATER) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.channel.removeEventListener('bufferedamountlow', done);
          resolve();
        };
        const timer = setTimeout(done, 1000);
        this.channel.addEventListener('bufferedamountlow', done);
      });
    }
    if (this.channel.readyState === 'open') this.channel.send(data);
  }

  private end(reason: CloseReason): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.lostTimer);
    this.failOpen(new Error('doğrudan bağlantı kurulamadı'));
    this.pc.close();
    this.handlers?.close(reason);
  }

  /** Karşı tarafa haber vererek kapatır; kendi close işleyicimiz çağrılmaz. */
  bye(): void {
    if (this.closed) return;
    if (this.farewell.readyState === 'open') this.farewell.send('bye');
    this.closed = true;
    clearTimeout(this.lostTimer);
    this.failOpen(new Error('kapatıldı'));
    // Veda yola çıkabilsin diye kapanış bir an bekletilir.
    setTimeout(() => this.pc.close(), 1000);
  }

  async createOffer(): Promise<string> {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    return this.gathered();
  }

  async createAnswer(offer: string): Promise<string> {
    await this.pc.setRemoteDescription({ type: 'offer', sdp: offer });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    return this.gathered();
  }

  async acceptAnswer(answer: string): Promise<void> {
    if (this.pc.signalingState === 'have-local-offer') await this.pc.setRemoteDescription({ type: 'answer', sdp: answer });
  }

  /** Bağlantı adayları toplanınca tamamlanmış SDP'yi verir (en çok 3 sn bekler). */
  private async gathered(): Promise<string> {
    if (this.pc.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3000);
        this.pc.addEventListener('icegatheringstatechange', () => {
          if (this.pc.iceGatheringState !== 'complete') return;
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return this.pc.localDescription!.sdp;
  }
}
