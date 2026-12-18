// Video room adapter. The real provider (e.g. 100ms / Daily / Twilio) plugs in behind this
// interface; until the API picks one, the web app ships a stub that simulates joining.
export type VideoState = 'idle' | 'joining' | 'connected' | 'ended' | 'error';
export interface VideoAdapter {
  join(roomId: string, token: string, el: HTMLElement | null): Promise<void>;
  leave(): Promise<void>;
  setMic(on: boolean): void;
  setCamera(on: boolean): void;
}
export class StubVideoAdapter implements VideoAdapter {
  async join(_roomId: string, token: string) { if (!token) throw new Error('No video token'); await new Promise((r) => setTimeout(r, 400)); }
  async leave() { /* nothing to tear down */ }
  setMic() { /* stub */ }
  setCamera() { /* stub */ }
}
export const createVideoAdapter = (): VideoAdapter => new StubVideoAdapter();
