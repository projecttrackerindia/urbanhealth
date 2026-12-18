// VideoRoom adapter. The screens only talk to this interface; the real video SDK
// (e.g. 100ms / Twilio / Agora, chosen by the API's `provider` in GET /bookings/:id/video-token)
// is plugged in later by adding an implementation and registering it in `createVideoRoom`.

export type VideoRoomState = 'idle' | 'connecting' | 'waiting' | 'in_call' | 'ended' | 'error';
export type NetworkQuality = 'good' | 'weak' | 'bad';
export type VideoRoomEvent =
  | { type: 'state'; state: VideoRoomState }
  | { type: 'network'; quality: NetworkQuality }
  | { type: 'remote'; joined: boolean; name?: string }
  | { type: 'error'; message: string };

export interface VideoRoom {
  readonly provider: string;
  join(opts: { roomId: string; token: string; displayName: string }): Promise<void>;
  leave(): Promise<void>;
  setCameraEnabled(on: boolean): Promise<void>;
  setMicEnabled(on: boolean): Promise<void>;
  switchCamera(): Promise<void>;
  on(listener: (e: VideoRoomEvent) => void): () => void;
}

/** In-memory implementation for tests, web and Expo Go: the doctor "joins" after a short delay. */
export class TestVideoRoom implements VideoRoom {
  readonly provider = 'test';
  private listeners = new Set<(e: VideoRoomEvent) => void>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  constructor(private opts: { remoteJoinAfterMs?: number; remoteName?: string } = {}) {}
  private emit(e: VideoRoomEvent) { this.listeners.forEach((l) => l(e)); }
  async join() {
    this.emit({ type: 'state', state: 'connecting' });
    this.timers.push(setTimeout(() => { this.emit({ type: 'state', state: 'waiting' }); this.emit({ type: 'network', quality: 'good' }); }, 600));
    this.timers.push(setTimeout(() => {
      this.emit({ type: 'remote', joined: true, name: this.opts.remoteName });
      this.emit({ type: 'state', state: 'in_call' });
    }, this.opts.remoteJoinAfterMs ?? 5000));
  }
  async leave() { this.timers.forEach(clearTimeout); this.emit({ type: 'state', state: 'ended' }); }
  async setCameraEnabled() {}
  async setMicEnabled() {}
  async switchCamera() {}
  on(l: (e: VideoRoomEvent) => void) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
}

export function createVideoRoom(provider: string, opts: { remoteName?: string } = {}): VideoRoom {
  switch (provider) {
    // case '100ms': return new HmsVideoRoom();  <- real SDK goes here
    default: return new TestVideoRoom({ remoteName: opts.remoteName });
  }
}
