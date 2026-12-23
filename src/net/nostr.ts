import { schnorr } from '@noble/curves/secp256k1.js';
import { type Secret, seal, toHex, unseal } from '../core/code';

/** 20000–29999 arası "geçici" türdür: aktarıcı iletir, saklaması beklenmez. */
const KIND = 24517;

/**
 * Aynı kodu bilen iki tarafın, bağlantı kurulana kadar küçük şifreli mesajlar
 * bıraktığı kanal. Aynı mesaj birkaç aktarıcıdan birden gelir; tekrarlar elenir.
 */
export class Signal {
  onMessage: (msg: unknown) => void = () => {};
  onStatus: (openRelays: number) => void = () => {};

  private sockets = new Map<string, WebSocket>();
  private seen = new Set<string>();
  private secretKey = schnorr.utils.randomSecretKey();
  private publicKey = toHex(schnorr.getPublicKey(this.secretKey));
  private closed = false;

  constructor(
    private secret: Secret,
    relays: string[],
  ) {
    for (const url of relays) this.open(url, 1000);
  }

  get openRelays(): number {
    return [...this.sockets.values()].filter((s) => s.readyState === WebSocket.OPEN).length;
  }

  private open(url: string, retryIn: number): void {
    if (this.closed) return;
    const ws = new WebSocket(url);
    this.sockets.set(url, ws);
    ws.onopen = () => {
      retryIn = 1000;
      ws.send(JSON.stringify(['REQ', 'farkal', { kinds: [KIND], '#x': [this.secret.topic] }]));
      this.onStatus(this.openRelays);
    };
    ws.onmessage = (e) => void this.receive(e.data);
    ws.onclose = () => {
      if (this.closed) return;
      this.onStatus(this.openRelays);
      setTimeout(() => this.open(url, Math.min(retryIn * 2, 30_000)), retryIn);
    };
  }

  private async receive(raw: unknown): Promise<void> {
    try {
      const [type, , event] = JSON.parse(String(raw));
      if (type !== 'EVENT' || event.pubkey === this.publicKey || this.seen.has(event.id)) return;
      this.seen.add(event.id);
      // İmza denetlenmez: iletinin kodu bilen kişiden geldiğini AES-GCM zaten kanıtlar.
      const msg = await unseal(this.secret.key, event.content);
      if (!this.closed) this.onMessage(msg);
    } catch {
      // Bozuk veya başkasına ait ileti.
    }
  }

  async send(msg: object): Promise<void> {
    const event = {
      pubkey: this.publicKey,
      created_at: Math.floor(Date.now() / 1000),
      kind: KIND,
      tags: [['x', this.secret.topic]],
      content: await seal(this.secret.key, msg),
    };
    const body = JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]);
    const id = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
    const signed = JSON.stringify(['EVENT', { ...event, id: toHex(id), sig: toHex(schnorr.sign(id, this.secretKey)) }]);
    for (const ws of this.sockets.values()) if (ws.readyState === WebSocket.OPEN) ws.send(signed);
  }

  close(): void {
    this.closed = true;
    for (const ws of this.sockets.values()) ws.close();
  }
}
