import { DEFAULT_RELAYS } from './relays';

export const RELAYS: string[] = (import.meta.env.VITE_RELAYS as string | undefined)?.split(',') ?? DEFAULT_RELAYS;

/** STUN, tarayıcıya kendi dış adresini söyler; dosya taşımaz. */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

/** Bütün dillerde aynı: iki taraf farklı dil kullansa da yedekler tanınır. */
export const BACKUP_DIR = '_farkal-backup';
