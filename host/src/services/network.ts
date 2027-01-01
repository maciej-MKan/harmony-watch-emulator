import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { WatchState } from '../state.js';
import { invalid, ServiceError } from './storage.js';

export interface NetLog { method: string; url: string; status?: number; error?: string; ms: number; bytes?: number }

function checkUrl(url: unknown): URL {
  if (typeof url !== 'string') throw invalid();
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw invalid(); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw invalid();
  return parsed;
}

/** Kody @ohos.net.http to 2300000 i numer błędu curl. */
const CURL: Record<string, number> = { ENOTFOUND: 6, EAI_AGAIN: 6, ECONNREFUSED: 7, EHOSTUNREACH: 7, ENETUNREACH: 7, UND_ERR_CONNECT_TIMEOUT: 28,
  UND_ERR_SOCKET: 52, ECONNRESET: 56, CERT_HAS_EXPIRED: 60, DEPTH_ZERO_SELF_SIGNED_CERT: 60, SELF_SIGNED_CERT_IN_CHAIN: 60,
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 60, ERR_TLS_CERT_ALTNAME_INVALID: 60 };
/** Kody i komunikaty @system.fetch z Watch Fit 3. Każdy nieudany dostęp do serwera to -6, niepoprawny adres to -1. */
const CONNECT_FAILED = { code: -6, text: 'WebClient connect failed\r\n' }, COMMON_ERROR = { code: -1, text: 'WebClient common error\r\n' };
const HTTP_MAX = 5 * 1024 * 1024;
interface SendOptions { signal: AbortSignal; timeout: number }

export class Network {
  private lastEnd = 0;
  private active = new AbortController();
  private downloads = new Map<string, Promise<{ uri: string }>>();
  private readonly requests = new Map<number, AbortController>();
  private nextToken = 1;
  constructor(private readonly state: () => WatchState, private readonly log: (entry: NetLog) => void,
    private readonly resolveFile: (uri: unknown) => string) {}

  abort(): void { this.active.abort(); }

  /** Z `ohos` obowiązują zasady @ohos.net.http: własny limit czasu, przerywanie i kody curl. */
  private async send(url: URL, init: RequestInit, ohos?: SendOptions): Promise<{ response: Response; body: Buffer }> {
    const started = Date.now(), state = this.state(), method = init.method ?? 'GET';
    const fail = (code: number, message: string, data = message) => {
      this.log({ method, url: url.href, error: message, ms: Date.now() - started });
      return new ServiceError(code, data);
    };
    if (state.network === 'none') throw ohos ? fail(2300006, 'network unavailable') : fail(CONNECT_FAILED.code, 'network unavailable', CONNECT_FAILED.text);
    if (!ohos && state.fetchGapMs > 0 && started - this.lastEnd < state.fetchGapMs) throw fail(-9, 'request sent too soon after the previous one');
    try {
      if (state.fetchDelayMs > 0) await new Promise((r) => setTimeout(r, state.fetchDelayMs));
      const response = await fetch(url, { ...init, signal: AbortSignal.any([this.active.signal, AbortSignal.timeout(ohos?.timeout ?? 30_000), ...(ohos ? [ohos.signal] : [])]) });
      const body = Buffer.from(await response.arrayBuffer());
      this.log({ method, url: url.href, status: response.status, ms: Date.now() - started, bytes: body.length });
      return { response, body };
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      const curl = (e as Error).name === 'TimeoutError' ? 28 : CURL[cause?.code ?? ''] ?? 999;
      const message = cause?.code ?? cause?.message ?? (e as Error).message;
      if (ohos) throw fail(2300000 + curl, message);
      const { code, text } = [6, 7, 60].includes(curl) ? CONNECT_FAILED : COMMON_ERROR;
      throw fail(code, message, text);
    } finally {
      this.lastEnd = Date.now();
    }
  }

  async fetch(o: Record<string, any>): Promise<object> {
    let url: URL;
    try { url = checkUrl(o.url); } catch { throw new ServiceError(COMMON_ERROR.code, COMMON_ERROR.text); }
    const method = String(o.method ?? 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT'].includes(method)) throw invalid();
    const headers = new Headers();
    for (const [k, v] of Object.entries(o.header ?? {})) headers.set(k, String(v));
    let body: string | undefined;
    if (o.data !== undefined && o.data !== null) {
      const form = typeof o.data === 'object' ? new URLSearchParams(Object.entries(o.data).map(([k, v]) => [k, String(v)])).toString() : null;
      if (method === 'GET' || method === 'HEAD') url.search += `${url.search ? '&' : ''}${form ?? o.data}`;
      else {
        body = form ?? String(o.data);
        if (!headers.has('content-type')) headers.set('content-type', form !== null ? 'application/x-www-form-urlencoded' : 'text/plain');
      }
    }
    const r = await this.send(url, { method, headers, body });
    const text = r.body.toString('utf8');
    let data: unknown = text;
    if (o.responseType === 'json') { try { data = JSON.parse(text); } catch { throw new ServiceError(200, 'response is not valid JSON'); } }
    return { code: r.response.status, data, headers: Object.fromEntries(r.response.headers) };
  }

  /** @ohos.net.http: request i requestInStream. */
  async http(o: Record<string, any>): Promise<object> {
    let url: URL;
    try { url = new URL(o.url); } catch { throw new ServiceError(2300003, 'URL using bad/illegal format or missing URL'); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ServiceError(2300001, 'Unsupported protocol');
    const method = String(o.method ?? 'GET').toUpperCase(), headers = new Headers();
    for (const [k, v] of Object.entries(o.header ?? {})) headers.set(k, String(v));
    let body: string | Uint8Array<ArrayBuffer> | undefined;
    const data = o.extraData, plain = data && typeof data === 'object';
    const form = () => new URLSearchParams(Object.entries(data).map(([k, v]) => [k, String(v)])).toString();
    if (['GET', 'HEAD', 'OPTIONS', 'DELETE', 'TRACE', 'CONNECT'].includes(method)) {
      if (data) url.search += `${url.search ? '&' : ''}${plain ? form() : data}`;
    } else {
      if (!headers.has('content-type')) headers.set('content-type', 'application/json');
      if (o.extraHex !== undefined) body = new Uint8Array(Buffer.from(o.extraHex, 'hex'));
      else if (data !== undefined) body = !plain ? String(data) : headers.get('content-type')!.includes('urlencoded') ? form() : JSON.stringify(data);
    }
    const abort = new AbortController();
    this.requests.set(o.id, abort);
    const started = Date.now();
    try {
      const timeout = Number(o.readTimeout ?? 60_000) || 2 ** 31 - 1;
      const r = await this.send(url, { method, headers, body }, { signal: abort.signal, timeout });
      if (r.body.length > Math.min(Number(o.maxLimit ?? HTTP_MAX), 100 * 1024 * 1024)) throw new ServiceError(2300023, 'Failed to write the received data to the disk or application');
      const h = r.response.headers;
      const resultType = o.expectDataType ?? (/octet-stream|^image\//.test(h.get('content-type') ?? '') ? 2 : 0);
      let result: unknown = resultType === 2 ? undefined : r.body.toString('utf8');
      if (resultType === 1) { try { result = JSON.parse(result as string); } catch { throw new ServiceError(2300999, 'response is not valid JSON'); } }
      return { ...(resultType === 2 ? { hex: r.body.toString('hex') } : { result }), resultType, responseCode: r.response.status,
        header: Object.fromEntries(h), cookies: h.getSetCookie().join('\r\n'), performanceTiming: { totalFinishTiming: Date.now() - started } };
    } finally { this.requests.delete(o.id); }
  }
  destroyHttp(id: number): void { this.requests.get(id)?.abort(); }

  async upload(o: Record<string, any>): Promise<object> {
    const url = checkUrl(o.url);
    if (!Array.isArray(o.files) || !o.files.length) throw invalid();
    const form = new FormData();
    for (const item of o.data ?? []) form.append(String(item.name), String(item.value));
    for (const f of o.files) {
      form.append(f.name ?? 'file', new Blob([readFileSync(this.resolveFile(f.uri))], { type: f.type ?? '' }), f.filename ?? path.basename(f.uri));
    }
    const headers = new Headers(Object.entries(o.header ?? {}).map(([k, v]) => [k, String(v)]));
    headers.delete('content-type');
    const r = await this.send(url, { method: String(o.method ?? 'POST').toUpperCase(), headers, body: form });
    return { code: r.response.status, data: r.body.toString('utf8'), headers: Object.fromEntries(r.response.headers) };
  }

  download(o: Record<string, any>): { token: string } {
    const url = checkUrl(o.url);
    const token = String(this.nextToken++);
    const name = path.basename(String(o.filename ?? url.pathname)) || 'download';
    const uri = `internal://app/${name}`, target = this.resolveFile(uri);
    const job = this.send(url, {}).then(({ response, body }) => {
      if (!response.ok) throw new ServiceError(response.status, `HTTP ${response.status}`);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, body);
      return { uri };
    });
    job.catch(() => { /* wynik odbierze onDownloadComplete */ });
    this.downloads.set(token, job);
    return { token };
  }

  onDownloadComplete(o: Record<string, any>): Promise<{ uri: string }> {
    const job = this.downloads.get(String(o.token));
    if (!job) throw invalid();
    return job;
  }
}
