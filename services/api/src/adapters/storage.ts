import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** Private file storage. Signed URLs live 5 minutes (CONTRACT §11). */
export const SIGNED_URL_TTL_SEC = 300;

export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<{ body: Buffer; contentType: string } | null>;
  signedGetUrl(key: string): Promise<string>;
  signedPutUrl(key: string, contentType: string): Promise<string>;
}

export class LocalStorage implements Storage {
  constructor(private dir: string, private baseUrl: string, private secret: string) {}
  private file(key: string) {
    const safe = path.normalize(key).replace(/^(\.\.(\/|\\|$))+/, '');
    return path.join(this.dir, safe);
  }
  sign(op: 'get' | 'put', key: string, exp: number) {
    return crypto.createHmac('sha256', this.secret).update(`${op}:${key}:${exp}`).digest('hex').slice(0, 32);
  }
  verify(op: 'get' | 'put', key: string, exp: number, sig: string) {
    if (!exp || exp * 1000 < Date.now()) return false;
    const want = this.sign(op, key, exp);
    return want.length === sig.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
  }
  async put(key: string, body: Buffer, contentType: string) {
    const f = this.file(key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, body);
    await fs.writeFile(`${f}.meta`, JSON.stringify({ contentType }));
  }
  async get(key: string): Promise<{ body: Buffer; contentType: string } | null> {
    try {
      const body = await fs.readFile(this.file(key));
      const meta = JSON.parse(await fs.readFile(`${this.file(key)}.meta`, 'utf8').catch(() => '{}')) as { contentType?: string };
      return { body, contentType: meta.contentType ?? 'application/octet-stream' };
    } catch {
      return null;
    }
  }
  private url(op: 'get' | 'put', key: string) {
    const exp = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SEC;
    return `${this.baseUrl}/v1/files/${op === 'get' ? 'get' : 'put'}?key=${encodeURIComponent(key)}&exp=${exp}&sig=${this.sign(op, key, exp)}`;
  }
  async signedGetUrl(key: string) { return this.url('get', key); }
  async signedPutUrl(key: string) { return this.url('put', key); }
}

/**
 * Google Cloud Storage, authenticated as the service's own identity (no keys — the org forbids them).
 * Files stay private in the bucket; downloads/uploads go through the API's own short-lived signed links
 * (same /v1/files/get|put routes as LocalStorage), so no signBlob permission is needed.
 */
export class GcsStorage extends LocalStorage {
  private bucketName: string;
  private bucketP?: Promise<import('@google-cloud/storage').Bucket>;
  constructor(bucket: string, baseUrl: string, secret: string) {
    super('', baseUrl, secret);
    this.bucketName = bucket;
  }
  private bucket() {
    this.bucketP ??= import('@google-cloud/storage').then(({ Storage }) => new Storage().bucket(this.bucketName));
    return this.bucketP;
  }
  override async put(key: string, body: Buffer, contentType: string) {
    await (await this.bucket()).file(key).save(body, { contentType, resumable: false });
  }
  override async get(key: string) {
    try {
      const f = (await this.bucket()).file(key);
      const [[body], [meta]] = await Promise.all([f.download(), f.getMetadata()]);
      return { body: Buffer.from(body), contentType: meta.contentType ?? 'application/octet-stream' };
    } catch {
      return null;
    }
  }
}

export class S3Storage implements Storage {
  private s3: S3Client;
  constructor(private bucket: string, region: string, endpoint?: string) {
    this.s3 = new S3Client({ region, endpoint, forcePathStyle: !!endpoint });
  }
  async put(key: string, body: Buffer, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: 'AES256' }));
  }
  async get(key: string) {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const body = Buffer.from(await r.Body!.transformToByteArray());
      return { body, contentType: r.ContentType ?? 'application/octet-stream' };
    } catch {
      return null;
    }
  }
  async signedGetUrl(key: string) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: SIGNED_URL_TTL_SEC });
  }
  async signedPutUrl(key: string, contentType: string) {
    return getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }), { expiresIn: SIGNED_URL_TTL_SEC });
  }
}
