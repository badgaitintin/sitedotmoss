/**
 * Talk2Me — Client-Side Latent Encoder-Decoder & Causal ONNX Runtime Engine
 * ───────────────────────────────────────────────────────────────────────────
 * Runs `Talk2Me, Rosalia`, `Talk2Me, Robyn`, and `Talk2Me, Robyn (Immediately)`
 * locally in the browser via ONNX Runtime Web.
 */

import { ORT_SCRIPT_URL } from '../nextwbc/onnx-backend';
import {
  Talk2MeTokenizer,
  parseSentencePieceModel,
  type DialogueTurn,
  type Talk2MeConfig,
} from './tokenizer';
import {
  shouldUseMemoryMode,
  retrieveRobynAnswer,
  cleanRobynChatOutput,
} from './robyn-immediately';

export { ORT_SCRIPT_URL };

export type Talk2MeModelId = 'rosalia' | 'robyn' | 'robyn-immediately';

export interface Talk2MeModelSpec {
  readonly id: Talk2MeModelId;
  readonly label: string;
  readonly basePath: string;
  readonly configUrl?: string;
  readonly bpeModelUrl?: string;
  readonly tokenizerJsonUrl?: string;
  readonly encoderUrl?: string;
  readonly decoderUrl?: string;
  readonly causalOnnxUrl?: string;
  readonly defaultCtxLen: number;
  readonly defaultTgtLen: number;
  readonly defaultDModel: number;
  readonly defaultKSem: number;
  readonly defaultMEnt: number;
  readonly defaultVocabSize: number;
  readonly approxSizeMb: number;
  readonly fixedPrefix: boolean;
}

export const MODEL_CONFIGS: Record<Talk2MeModelId, Talk2MeModelSpec> = {
  rosalia: {
    id: 'rosalia',
    label: 'Talk2Me, Rosalia',
    basePath: '/Talk2Me/talktome-rosalia',
    bpeModelUrl: '/Talk2Me/talktome-rosalia/talk2me_rosalia_bpe.model',
    encoderUrl: '/Talk2Me/talktome-rosalia/talk2me_rosalia_encoder_int8.onnx',
    decoderUrl: '/Talk2Me/talktome-rosalia/talk2me_rosalia_decoder_int8.onnx',
    defaultCtxLen: 1024,
    defaultTgtLen: 48,
    defaultDModel: 256,
    defaultKSem: 32,
    defaultMEnt: 32,
    defaultVocabSize: 12000,
    approxSizeMb: 38,
    fixedPrefix: true,
  },
  robyn: {
    id: 'robyn',
    label: 'Talk2Me, Robyn',
    basePath: '/Talk2Me/talktome-robyn',
    bpeModelUrl: '/Talk2Me/talktome-robyn/talk2me_rose_v2_bpe.model',
    encoderUrl: '/Talk2Me/talktome-robyn/rose_v3_encoder_int8.onnx',
    decoderUrl: '/Talk2Me/talktome-robyn/rose_v3_decoder_int8.onnx',
    defaultCtxLen: 1024,
    defaultTgtLen: 48,
    defaultDModel: 384,
    defaultKSem: 64,
    defaultMEnt: 64,
    defaultVocabSize: 16000,
    approxSizeMb: 41,
    fixedPrefix: true,
  },
  'robyn-immediately': {
    id: 'robyn-immediately',
    label: 'Talk2Me, Robyn (Immediately)',
    basePath: '/Talk2Me/talktome-robyn-immediately',
    tokenizerJsonUrl: 'https://huggingface.co/badgaitintin/Talk2Me/resolve/main/tokenizer.json',
    causalOnnxUrl: '/Talk2Me/talktome-robyn-immediately/talk2me_sft_int8.onnx',
    defaultCtxLen: 1072,
    defaultTgtLen: 64,
    defaultDModel: 384,
    defaultKSem: 64,
    defaultMEnt: 4,
    defaultVocabSize: 30524,
    approxSizeMb: 23.5,
    fixedPrefix: false,
  },
};

interface OrtTensor {
  readonly data: Float32Array | BigInt64Array | Uint8Array;
  readonly dims: readonly number[];
}

interface OrtSession {
  readonly inputNames?: readonly string[];
  readonly outputNames?: readonly string[];
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
}

interface OrtSessionOptions {
  executionProviders: string[];
  graphOptimizationLevel?: 'disabled' | 'basic' | 'extended' | 'all';
}

interface OrtGlobal {
  InferenceSession: {
    create(model: ArrayBuffer, options?: OrtSessionOptions): Promise<OrtSession>;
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
  readonly ctxMaxLen: number;
  readonly elapsedMs: number;
}

export type ProgressCallback = (progressPct: number, statusText: string) => void;

interface WordPieceVocab {
  tokenToId: Map<string, number>;
  idToToken: string[];
  clsId: number;
  sepId: number;
  padId: number;
  unkId: number;
  userId: number;
  botId: number;
}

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

function buildWordPieceVocab(raw: Record<string, unknown>): WordPieceVocab {
  const modelObj = (raw.model as Record<string, unknown>) ?? {};
  const vocabObj = (modelObj.vocab as Record<string, number>) ?? {};
  const tokenToId = new Map<string, number>(Object.entries(vocabObj));

  const added = Array.isArray(raw.added_tokens)
    ? (raw.added_tokens as Array<{ id?: number; content?: string }>)
    : [];
  for (const item of added) {
    if (typeof item.content === 'string' && typeof item.id === 'number') {
      tokenToId.set(item.content, item.id);
    }
  }

  const maxId = Math.max(...Array.from(tokenToId.values()), 0);
  const idToToken = new Array<string>(maxId + 1).fill('');
  for (const [tok, id] of tokenToId.entries()) {
    if (id >= 0 && id < idToToken.length) idToToken[id] = tok;
  }

  return {
    tokenToId,
    idToToken,
    padId: tokenToId.get('[PAD]') ?? 0,
    unkId: tokenToId.get('[UNK]') ?? 100,
    clsId: tokenToId.get('[CLS]') ?? 101,
    sepId: tokenToId.get('[SEP]') ?? 102,
    userId: tokenToId.get('<user>') ?? 30522,
    botId: tokenToId.get('<bot>') ?? 30523,
  };
}

function encodeWordPieceText(text: string, wp: WordPieceVocab): number[] {
  const lower = text.toLowerCase();
  const words = lower.match(/[a-z0-9]+|[^\sa-z0-9]/g) ?? [];
  const ids: number[] = [];

  for (const word of words) {
    if (wp.tokenToId.has(word)) {
      ids.push(wp.tokenToId.get(word)!);
      continue;
    }
    let start = 0;
    let isBad = false;
    const subIds: number[] = [];
    while (start < word.length) {
      let end = word.length;
      let curSubId: number | undefined;
      while (start < end) {
        const substr = (start > 0 ? '##' : '') + word.slice(start, end);
        const found = wp.tokenToId.get(substr);
        if (found !== undefined) {
          curSubId = found;
          break;
        }
        end -= 1;
      }
      if (curSubId === undefined) {
        isBad = true;
        break;
      }
      subIds.push(curSubId);
      start = end;
    }
    if (isBad) {
      ids.push(wp.unkId);
    } else {
      ids.push(...subIds);
    }
  }
  return ids;
}

function encodeTalk2MeCausalTurns(turns: readonly DialogueTurn[], wp: WordPieceVocab, maxLen: number): bigint[] {
  const ids: number[] = [wp.clsId];
  for (const t of turns) {
    const roleTok = t.role === 'user' ? wp.userId : wp.botId;
    ids.push(roleTok, ...encodeWordPieceText(t.text, wp));
  }
  ids.push(wp.botId);

  if (ids.length > maxLen) {
    const tail = ids.slice(ids.length - (maxLen - 1));
    return [wp.clsId, ...tail].map(BigInt);
  }
  return ids.map(BigInt);
}

function decodeWordPieceIds(ids: readonly number[], wp: WordPieceVocab): string {
  const parts: string[] = [];
  for (const id of ids) {
    if (id === wp.padId || id === wp.clsId || id === wp.sepId || id === wp.userId || id === wp.botId) {
      continue;
    }
    const tok = wp.idToToken[id] ?? '';
    if (!tok) continue;
    if (tok.startsWith('##')) {
      if (parts.length > 0) {
        parts[parts.length - 1] += tok.slice(2);
      } else {
        parts.push(tok.slice(2));
      }
    } else {
      parts.push(tok);
    }
  }
  return parts
    .join(' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\b(i|you|we|they|he|she|it|that|what|who|where|how|don|didn|doesn|won|wouldn|couldn|shouldn|isn|aren|wasn|weren|haven|hasn|hadn|can)\s+'\s*(m|re|ve|ll|d|s|t)\b/gi, "$1'$2")
    .replace(/\s+/g, ' ')
    .trim();
}

export function selectNextToken(
  rawLogits: Float32Array,
  blockedIds: readonly number[],
  generatedSoFar: readonly number[],
  options: Pick<GenerateOptions, 'temperature' | 'topP' | 'repetitionPenalty'>,
  pieces?: readonly string[],
  bannedTrigrams?: ReadonlySet<string>
): number {
  const logits = Float32Array.from(rawLogits);

  for (const sid of blockedIds) {
    if (sid >= 0 && sid < logits.length) logits[sid] = -Infinity;
  }

  if (bannedTrigrams && generatedSoFar.length >= 2) {
    const a = generatedSoFar[generatedSoFar.length - 2];
    const b = generatedSoFar[generatedSoFar.length - 1];
    const prefix = `${a},${b},`;
    for (const trigram of bannedTrigrams) {
      if (trigram.startsWith(prefix)) {
        const c = Number(trigram.slice(prefix.length));
        if (c >= 0 && c < logits.length) {
          logits[c] = -Infinity;
        }
      }
    }
  }

  const repPenalty = options.repetitionPenalty ?? 1.25;
  if (repPenalty > 1.0 && generatedSoFar.length > 0) {
    const uniquePrev = new Set(generatedSoFar);
    for (const prevId of uniquePrev) {
      const val = logits[prevId];
      if (!Number.isFinite(val)) continue;
      if (pieces && pieces[prevId]) {
        const piece = pieces[prevId].replace(/^(▁+|##)/, '');
        if (piece.length < 3 || !/[a-zA-Z]/.test(piece)) continue;
      }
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

function pickNum(obj: Record<string, unknown>, keys: string[], fallback: number): number {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return fallback;
}

export class Talk2MeEngine {
  readonly modelId: Talk2MeModelId;
  private tokenizer: Talk2MeTokenizer | null = null;
  private wpVocab: WordPieceVocab | null = null;
  private encSession: OrtSession | null = null;
  private decSession: OrtSession | null = null;
  private causalSession: OrtSession | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(modelId: Talk2MeModelId = 'rosalia') {
    this.modelId = modelId;
  }

  get spec(): Talk2MeModelSpec {
    return MODEL_CONFIGS[this.modelId];
  }

  private get isCausalSingleFile(): boolean {
    return Boolean(this.spec.causalOnnxUrl);
  }

  get isReady(): boolean {
    if (this.isCausalSingleFile) {
      return Boolean(this.wpVocab && this.causalSession);
    }
    return Boolean(this.tokenizer && this.encSession && this.decSession);
  }

  get ctxLen(): number {
    if (this.isCausalSingleFile) {
      return this.spec.defaultCtxLen;
    }
    return this.tokenizer?.cfg.ctx_len ?? this.spec.defaultCtxLen;
  }

  private async loadTokenizerConfig(): Promise<Talk2MeConfig> {
    let merged: Record<string, unknown> = {};
    if (this.spec.configUrl) {
      const res = await fetch(this.spec.configUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch config ${this.spec.configUrl} (${res.status})`);
      }
      const rawJson = (await res.json()) as Record<string, unknown>;
      const nestedCfg =
        typeof rawJson.config === 'object' && rawJson.config !== null
          ? (rawJson.config as Record<string, unknown>)
          : {};
      merged = { ...nestedCfg, ...rawJson };
    }

    const bpeRes = await fetch(this.spec.bpeModelUrl!);
    if (!bpeRes.ok) {
      throw new Error(`Failed to fetch BPE model ${this.spec.bpeModelUrl} (${bpeRes.status})`);
    }
    const bpeBuf = await bpeRes.arrayBuffer();
    const pieces = parseSentencePieceModel(bpeBuf);

    const specialBlocks = Array.isArray(merged.banned_ids)
      ? (merged.banned_ids as number[])
      : Array.isArray(merged.special_block_ids)
        ? (merged.special_block_ids as number[])
        : Array.isArray(merged.SPECIAL_BLOCK_IDS)
          ? (merged.SPECIAL_BLOCK_IDS as number[])
          : [0, 1, 2, 3, 5, 6];

    return {
      ctx_len: pickNum(merged, ['ctx', 'ctx_len', 'CTX_LEN', 'max_ctx_len', 'seq_len'], this.spec.defaultCtxLen),
      tgt_len: pickNum(merged, ['tgt', 'tgt_len', 'TGT_LEN', 'max_tgt_len', 'max_new_tokens'], this.spec.defaultTgtLen),
      d_model: pickNum(merged, ['d_model', 'D_MODEL'], this.spec.defaultDModel),
      k_semantic: pickNum(merged, ['k_sem', 'k_semantic', 'K_SEM'], this.spec.defaultKSem),
      m_entity: pickNum(merged, ['m_ent', 'm_entity', 'M_ENT'], this.spec.defaultMEnt),
      vocab_size: pickNum(merged, ['vocab', 'vocab_size', 'VOCAB_SIZE', 'VOCAB'], pieces.length || this.spec.defaultVocabSize),
      pad_id: pickNum(merged, ['pad_id', 'PAD_ID'], 0),
      bos_id: pickNum(merged, ['bos_id', 'BOS_ID'], 2),
      eou_id: pickNum(merged, ['eou_id', 'EOU_ID', 'eos_id', 'EOS_ID'], 4),
      special_block_ids: specialBlocks,
      pieces,
    };
  }

  async init(onProgress?: ProgressCallback): Promise<void> {
    if (this.isReady) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const ort = getOrt();
        ort.env.wasm.wasmPaths = ORT_SCRIPT_URL.slice(0, ORT_SCRIPT_URL.lastIndexOf('/') + 1);

        if (this.isCausalSingleFile && this.spec.causalOnnxUrl) {
          onProgress?.(5, 'loading tokenizer…');
          const tokRes = await fetch(this.spec.tokenizerJsonUrl!);
          if (!tokRes.ok) {
            throw new Error(`Failed to fetch tokenizer (${tokRes.status})`);
          }
          const tokJson = (await tokRes.json()) as Record<string, unknown>;
          this.wpVocab = buildWordPieceVocab(tokJson);

          onProgress?.(12, 'downloading model…');
          const modelBuf = await fetchBufferWithProgress(this.spec.causalOnnxUrl, (loaded, total) => {
            const pct = 12 + Math.round((loaded / Math.max(1, total)) * 72);
            onProgress?.(pct, `downloading model (${(loaded / 1048576).toFixed(1)} MB)…`);
          });

          onProgress?.(88, 'initializing wasm session…');
          this.causalSession = await ort.InferenceSession.create(modelBuf, {
            executionProviders: ['wasm'],
            graphOptimizationLevel: 'disabled',
          });
          onProgress?.(100, `${this.spec.label} ready`);
          return;
        }

        onProgress?.(5, 'loading tokenizer…');
        const cfg = await this.loadTokenizerConfig();
        this.tokenizer = new Talk2MeTokenizer(cfg);

        onProgress?.(10, 'downloading encoder…');
        const encBuf = await fetchBufferWithProgress(this.spec.encoderUrl!, (loaded, total) => {
          const pct = 10 + Math.round((loaded / Math.max(1, total)) * 35);
          onProgress?.(pct, `downloading encoder (${(loaded / 1048576).toFixed(1)} MB)…`);
        });

        onProgress?.(46, 'downloading decoder…');
        const decBuf = await fetchBufferWithProgress(this.spec.decoderUrl!, (loaded, total) => {
          const pct = 46 + Math.round((loaded / Math.max(1, total)) * 36);
          onProgress?.(pct, `downloading decoder (${(loaded / 1048576).toFixed(1)} MB)…`);
        });

        onProgress?.(85, 'initializing wasm encoder session…');
        this.encSession = await ort.InferenceSession.create(encBuf, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'disabled',
        });

        onProgress?.(94, 'initializing wasm decoder session…');
        this.decSession = await ort.InferenceSession.create(decBuf, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'disabled',
        });

        onProgress?.(100, `${this.spec.label} ready`);
      } catch (err) {
        this.initPromise = null;
        throw err;
      }
    })();

    return this.initPromise;
  }

  private async generateCausalSingleFile(
    turns: readonly DialogueTurn[],
    options: GenerateOptions,
    t0: number
  ): Promise<GenerateResult> {
    const ort = getOrt();
    const wp = this.wpVocab!;
    const session = this.causalSession!;
    const maxCtx = this.spec.defaultCtxLen;
    const maxNewTokens = this.spec.defaultTgtLen;

    const seqIds = encodeTalk2MeCausalTurns(turns, wp, maxCtx);
    const ctxTokenCount = seqIds.length;
    const inputName = session.inputNames?.[0] ?? 'input_ids';
    const outputName = session.outputNames?.[0] ?? 'logits';

    const blockedIds = [wp.padId, wp.unkId, wp.clsId, wp.botId];
    const generated: number[] = [];
    const bannedTrigrams = new Set<string>();

    for (let step = 0; step < maxNewTokens; step++) {
      const windowIds = seqIds.slice(-maxCtx);
      const tensor = new ort.Tensor('int64', BigInt64Array.from(windowIds), [1, windowIds.length]);
      const out = await session.run({ [inputName]: tensor });
      const logitsTensor = out[outputName] ?? Object.values(out)[0];
      const rawData = logitsTensor.data as Float32Array;
      const vocabSize = logitsTensor.dims[logitsTensor.dims.length - 1];
      const lastOffset = (windowIds.length - 1) * vocabSize;
      const stepLogits = rawData.subarray(lastOffset, lastOffset + vocabSize);

      const nextId = selectNextToken(
        stepLogits,
        blockedIds,
        generated,
        options,
        wp.idToToken,
        bannedTrigrams
      );

      if (nextId === wp.sepId || nextId === wp.userId || nextId === wp.padId) break;

      generated.push(nextId);
      seqIds.push(BigInt(nextId));

      if (generated.length >= 3) {
        const len = generated.length;
        bannedTrigrams.add(`${generated[len - 3]},${generated[len - 2]},${generated[len - 1]}`);
      }

      if (options.onToken) {
        const partial = decodeWordPieceIds(generated, wp);
        options.onToken(cleanRobynChatOutput(partial));
      }
    }

    const replyText = cleanRobynChatOutput(decodeWordPieceIds(generated, wp));
    return {
      replyText,
      entities: [],
      tokenIds: generated,
      ctxTokenCount,
      ctxMaxLen: maxCtx,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }

  async generateReply(
    turns: readonly DialogueTurn[],
    options: GenerateOptions = {}
  ): Promise<GenerateResult> {
    if (!this.isReady) {
      await this.init();
    }
    const t0 = performance.now();

    if (this.modelId === 'robyn-immediately' && shouldUseMemoryMode([...turns])) {
      const memReply = retrieveRobynAnswer([...turns]);
      if (memReply) {
        const ctxTokenCount = this.wpVocab
          ? encodeTalk2MeCausalTurns(turns, this.wpVocab, this.spec.defaultCtxLen).length
          : 0;
        options.onToken?.(memReply);
        return {
          replyText: memReply,
          entities: [],
          tokenIds: [],
          ctxTokenCount,
          ctxMaxLen: this.spec.defaultCtxLen,
          elapsedMs: Math.round(performance.now() - t0),
        };
      }
    }

    if (this.isCausalSingleFile) {
      return this.generateCausalSingleFile(turns, options, t0);
    }

    const ort = getOrt();
    const tokenizer = this.tokenizer!;
    const cfg = tokenizer.cfg;

    const ctxIds = tokenizer.encodeDialogueContext(turns, options.padAlign ?? 'left');
    let ctxTokenCount = 0;
    for (let i = 0; i < ctxIds.length; i++) {
      if (Number(ctxIds[i]) !== cfg.pad_id) ctxTokenCount++;
    }

    const encSession = this.encSession!;
    const decSession = this.decSession!;

    const encInputNames = encSession.inputNames ?? ['ctx'];
    const ctxKey = encInputNames.includes('ctx') ? 'ctx' : encInputNames[0];

    const encOut = await encSession.run({
      [ctxKey]: new ort.Tensor('int64', ctxIds, [1, cfg.ctx_len]),
    });

    const decInputNames = decSession.inputNames ?? [];
    const prefixKey = decInputNames.includes('dec_in')
      ? 'dec_in'
      : decInputNames.includes('prefix')
        ? 'prefix'
        : decInputNames.includes('prefix_ids')
          ? 'prefix_ids'
          : decInputNames[0] ?? 'prefix';

    const isFixedPrefix = this.spec.fixedPrefix;
    const prefixBuf = new BigInt64Array(cfg.tgt_len);
    prefixBuf.fill(BigInt(cfg.pad_id));
    prefixBuf[0] = BigInt(cfg.bos_id);

    const prefixDynamic: bigint[] = [BigInt(cfg.bos_id)];
    const generated: number[] = [];
    const bannedTrigrams = new Set<string>();

    for (let step = 0; step < cfg.tgt_len - 1; step++) {
      const prefixTensor = isFixedPrefix
        ? new ort.Tensor('int64', prefixBuf, [1, cfg.tgt_len])
        : new ort.Tensor('int64', BigInt64Array.from(prefixDynamic), [1, prefixDynamic.length]);

      const decFeeds: Record<string, OrtTensor> = {
        [prefixKey]: prefixTensor,
      };

      if (decInputNames.length === 0) {
        decFeeds.dec_in = prefixTensor;
        decFeeds.prefix = prefixTensor;
        decFeeds.prefix_ids = prefixTensor;
      }

      if (decInputNames.length > 0) {
        for (const inName of decInputNames) {
          if (inName === prefixKey) continue;
          if (encOut[inName]) {
            decFeeds[inName] = encOut[inName];
          }
        }
      } else {
        if (encOut.mem) decFeeds.mem = encOut.mem;
        if (encOut.mem_pad_mask) decFeeds.mem_pad_mask = encOut.mem_pad_mask;
      }

      const decOut = await decSession.run(decFeeds);

      const logitsTensor =
        decOut.next_logits ?? decOut.logits ?? Object.values(decOut)[0];
      const rawData = logitsTensor.data as Float32Array;
      const vocabSize = logitsTensor.dims[logitsTensor.dims.length - 1];

      const stepLogits = isFixedPrefix
        ? rawData.subarray(step * vocabSize, (step + 1) * vocabSize)
        : rawData.length > vocabSize
          ? rawData.subarray(rawData.length - vocabSize)
          : rawData;

      const nextId = selectNextToken(
        stepLogits,
        cfg.special_block_ids,
        generated,
        options,
        cfg.pieces,
        bannedTrigrams
      );

      if (nextId === cfg.pad_id || nextId === cfg.eou_id || nextId === 3 || nextId === 5) break;

      generated.push(nextId);
      if (generated.length >= 3) {
        const len = generated.length;
        bannedTrigrams.add(`${generated[len - 3]},${generated[len - 2]},${generated[len - 1]}`);
      }

      if (isFixedPrefix) {
        if (step + 1 < cfg.tgt_len) prefixBuf[step + 1] = BigInt(nextId);
      } else {
        prefixDynamic.push(BigInt(nextId));
      }

      if (options.onToken) {
        options.onToken(tokenizer.decode(generated));
      }
    }

    const replyText = tokenizer.decode(generated);
    const entTensor = encOut.ent_ids ?? encOut.entity_ids;
    const entities = entTensor
      ? Array.from(entTensor.data as BigInt64Array)
          .map(Number)
          .filter((id) => id !== cfg.pad_id)
          .map((id) => cfg.pieces[id]?.replaceAll('▁', '') ?? '')
          .filter(Boolean)
      : [];

    return {
      replyText,
      entities,
      tokenIds: generated,
      ctxTokenCount,
      ctxMaxLen: cfg.ctx_len,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }
}