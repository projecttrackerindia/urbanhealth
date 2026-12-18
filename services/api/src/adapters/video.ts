import crypto from 'node:crypto';

/** Video room provider. The fake one issues signed room tokens; swap in Daily/100ms/Agora behind this interface. */
export interface VideoProvider {
  createRoom(bookingId: string): Promise<{ roomId: string }>;
  token(roomId: string, identity: { userId: string; name: string; role: 'host' | 'guest' }, ttlSec: number): Promise<{ token: string; url: string; expiresAt: Date }>;
}

export class FakeVideo implements VideoProvider {
  constructor(private secret: string, private baseUrl: string) {}
  async createRoom(bookingId: string) {
    return { roomId: `room_${crypto.createHash('sha256').update(bookingId).digest('hex').slice(0, 16)}` };
  }
  async token(roomId: string, identity: { userId: string; name: string; role: 'host' | 'guest' }, ttlSec: number) {
    const expiresAt = new Date(Date.now() + ttlSec * 1000);
    const payload = Buffer.from(JSON.stringify({ roomId, sub: identity.userId, role: identity.role, exp: Math.floor(expiresAt.getTime() / 1000) })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
    return { token: `${payload}.${sig}`, url: `${this.baseUrl}/video/${roomId}`, expiresAt };
  }
}
