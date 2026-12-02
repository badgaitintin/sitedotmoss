/**
 * Talk2Me — Client-Side Latent Encoder-Decoder ONNX Runtime Engine
 * ───────────────────────────────────────────────────────────────────────────
 * Runs `latent_v24_encoder_int8.onnx` + `latent_v24_decoder_int8.onnx`
 * strictly in the browser via ONNX Runtime Web (WASM).
 *
 * Flow per reply:
 *   1. Encode up to `ctx_len` (96) tokens into O(1) hybrid latent memory (`mem`, 12x384).
 *   2. Autoregressively decode up to `tgt_len` (24) tokens referencing `mem`.
 */

import { ORT_SCRIPT_URL } from '../nextwbc/onnx-backend';
import {
  Talk2MeTokenizer,
  type DialogueTurn,
  type Talk2MeConfig,
} from './tokenizer';

export { ORT_SCRIPT_URL };

const MODEL_BASE = '/Talk2Me';
const CONFIG_URL = `${MODEL_BASE}/web_tokenizer_config.json`;
const ENCODER_URL = `${MODEL_BASE}/latent_v24_encoder_int8.onnx`;
const DECODER_URL = `${MODEL_BASE}/latent_v24_decoder_int8.onnx`;

interface OrtTensor {
  readonly data: Float32Array | BigInt64Array | Uint8Array;
  readonly dims: readonly number[];
}

interface OrtSession {
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
}

interface OrtGlobal {
  InferenceSession: {
    create(model: ArrayBuffer, options?: { executionProviders: string[] }): Promise<OrtSession>;
  };
  Tensor: new (
    type: 'float32' | 'int64' | 'bool',
    data: Float32Array | BigInt64Array | Uint8Array,
    dims: readonly number[]
  ) => OrtTensor;
  env: { wasm: { wasmPaths: string } };
}

export interface GenerateOptions {
  readonly temperature?: number;
  readonly topP?: number;
  readonly repetitionPenalty?: number;
  readonly padAlign?: 'left' | 'right';
  readonly onToken?: (partialReply: string) => void;
}

export interface GenerateResult {
  readonly replyText: string;
  readonly entities: string[];
  readonly tokenIds: number[];
  readonly ctxTokenCount: number;
  readonly elapsedMs: number;
}

export type ProgressCallback = (progressPct: number, statusText: string) => void;

function getOrt(): OrtGlobal {
  const ort = (globalThis as { ort?: OrtGlobal }).ort;
  if (!ort) {
    throw new Error('ONNX Runtime Web is not loaded yet.');
  }
  return ort;
}

async function fetchBufferWithProgress(
  url: string,
  onChunk: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (${res.status})`);
  }

  const totalHeader = res.headers.get('content-length');
  const total = totalHeader ? Number(totalHeader) : 0;

  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onChunk(buf.byteLength, buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onChunk(loaded, total);
    }
  }

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

/**
 * Picks next token ID using greedy argmax when `temperature <= 0`, or
 * temperature + nucleus (top-p) sampling with optional repetition penalty.
 */
export function selectNextToken(
  rawLogits: Float32Array,
  blockedIds: readonly number[],
  generatedSoFar: readonly number[],
  options: Pick<GenerateOptions, 'temperature' | 'topP' | 'repetitionPenalty'>
): number {
  const logits = Float32Array.from(rawLogits);

  for (const sid of blockedIds) {
    if (sid >= 0 && sid < logits.length) logits[sid] = -Infinity;
  }

  const repPenalty = options.repetitionPenalty ?? 1.0;
  if (repPenalty > 1.0 && generatedSoFar.length > 0) {
    for (const prevId of generatedSoFar) {
      const val = logits[prevId];
      if (!Number.isFinite(val)) continue;
      logits[prevId] = val > 0 ? val / repPenalty : val * repPenalty;
    }
  }

  const temp = options.temperature ?? 0;
  if (temp <= 0) {
    let bestId = 0;
    for (let i = 1; i < logits.length; i++) {
      if (logits[i] > logits[bestId]) bestId = i;
    }
    return bestId;
  }

  let maxLogit = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }

  const probs = new Float32Array(logits.length);
  let sumExp = 0;
  for (let i = 0; i < logits.length; i++) {
    if (!Number.isFinite(logits[i])) continue;
    const p = Math.exp((logits[i] - maxLogit) / temp);
    probs[i] = p;
    sumExp += p;
  }

  if (sumExp <= 0) return 0;

  const topP = Math.min(1, Math.max(0.05, options.topP ?? 0.9));
  const candidates: Array<{ id: number; prob: number }> = [];
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i] / sumExp;
    if (p > 1e-6) candidates.push({ id: i, prob: p });
  }
  candidates.sort((a, b) => b.prob - a.prob);

  let cumulative = 0;
  let cutoff = candidates.length;
  for (let i = 0; i < candidates.length; i++) {
    cumulative += candidates[i].prob;
    if (cumulative >= topP) {
      cutoff = i + 1;
      break;
    }
  }

  const slice = candidates.slice(0, Math.max(1, cutoff));
  let sliceSum = 0;
  for (const c of slice) sliceSum += c.prob;

  let r = Math.random() * sliceSum;
  for (const c of slice) {
    r -= c.prob;
    if (r <= 0) return c.id;
  }
  return slice[0].id;
}

export class Talk2MeEngine {
  private tokenizer: Talk2MeTokenizer | null = null;
  private encSession: OrtSession | null = null;
  private decSession: OrtSession | null = null;
  private initPromise: Promise<void> | null = null;

  get isReady(): boolean {
    return Boolean(this.tokenizer && this.encSession && this.decSession);
  }

  async init(onProgress?: ProgressCallback): Promise<void> {
    if (this.isReady) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const ort = getOrt();
        ort.env.wasm.wasmPaths = ORT_SCRIPT_URL.slice(0, ORT_SCRIPT_URL.lastIndexOf('/') + 1);

        onProgress?.(5, 'loading tokenizer config…');
        const cfgRes = await fetch(CONFIG_URL);
        if (!cfgRes.ok) throw new Error(`Failed to fetch tokenizer config (${cfgRes.status})`);
        const cfg = (await cfgRes.json()) as Talk2MeConfig;
        this.tokenizer = new Talk2MeTokenizer(cfg);

        onProgress?.(10, 'downloading encoder (~36 MB)…');
        const encBuf = await fetchBufferWithProgress(ENCODER_URL, (loaded, total) => {
          const pct = 10 + Math.round((loaded / Math.max(1, total)) * 35);
          onProgress?.(pct, `downloading encoder (${(loaded / 1048576).toFixed(1)} MB)…`);
        });

        onProgress?.(46, 'downloading decoder (~40 MB)…');
        const decBuf = await fetchBufferWithProgress(DECODER_URL, (loaded, total) => {
          const pct = 46 + Math.round((loaded / Math.max(1, total)) * 36);
          onProgress?.(pct, `downloading decoder (${(loaded / 1048576).toFixed(1)} MB)…`);
        });

        onProgress?.(85, 'initializing wasm encoder session…');
        this.encSession = await ort.InferenceSession.create(encBuf, {
          executionProviders: ['wasm'],
        });

        onProgress?.(94, 'initializing wasm decoder session…');
        this.decSession = await ort.InferenceSession.create(decBuf, {
          executionProviders: ['wasm'],
        });

        onProgress?.(100, 'model ready');
      } catch (err) {
        this.initPromise = null;
        throw err;
      }
    })();

    return this.initPromise;
  }

  async generateReply(
    turns: readonly DialogueTurn[],
    options: GenerateOptions = {}
  ): Promise<GenerateResult> {
    if (!this.isReady) {
      await this.init();
    }
    const ort = getOrt();
    const tokenizer = this.tokenizer!;
    const cfg = tokenizer.cfg;
    const t0 = performance.now();

    const ctxIds = tokenizer.encodeDialogueContext(turns, options.padAlign ?? 'left');
    let ctxTokenCount = 0;
    for (let i = 0; i < ctxIds.length; i++) {
      if (Number(ctxIds[i]) !== cfg.pad_id) ctxTokenCount++;
    }

    const encOut = await this.encSession!.run({
      ctx: new ort.Tensor('int64', ctxIds, [1, cfg.ctx_len]),
    });

    const prefix: bigint[] = [BigInt(cfg.bos_id)];
    const generated: number[] = [];

    for (let step = 0; step < cfg.tgt_len; step++) {
      const decOut = await this.decSession!.run({
        prefix_ids: new ort.Tensor('int64', BigInt64Array.from(prefix), [1, prefix.length]),
        mem: encOut.mem,
        mem_pad_mask: encOut.mem_pad_mask,
      });

      const logits = decOut.next_logits.data as Float32Array;
      const nextId = selectNextToken(logits, cfg.special_block_ids, generated, options);

      generated.push(nextId);
      prefix.push(BigInt(nextId));

      if (nextId === cfg.eou_id) break;

      if (options.onToken) {
        options.onToken(tokenizer.decode(generated));
      }
    }

    const replyText = tokenizer.decode(generated);
    const entities = Array.from(encOut.ent_ids.data as BigInt64Array)
      .map(Number)
      .filter((id) => id !== cfg.pad_id)
      .map((id) => cfg.pieces[id]?.replaceAll('▁', '') ?? '')
      .filter(Boolean);

    return {
      replyText,
      entities,
      tokenIds: generated,
      ctxTokenCount,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }
}
