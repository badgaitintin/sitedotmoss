/**
 * Talk2Me — Browser SentencePiece BPE Tokenizer & Dialogue Context Builder
 * ───────────────────────────────────────────────────────────────────────────
 * Driven directly by `/Talk2Me/web_tokenizer_config.json`. Implements
 * `nmt_nfkc` whitespace normalization, `add_dummy_prefix` (`▁`), UTF-8 byte
 * fallback (`<0x00>`..`<0xFF>`), and greedy min-rank BPE merging matching
 * `dd_soda_v24_bpe.model`.
 */

export interface Talk2MeConfig {
  readonly ctx_len: number;
  readonly tgt_len: number;
  readonly d_model: number;
  readonly k_semantic: number;
  readonly m_entity: number;
  readonly vocab_size: number;
  readonly pad_id: number;
  readonly bos_id: number;
  readonly eou_id: number;
  readonly special_block_ids: readonly number[];
  readonly pieces: readonly string[];
}

export interface DialogueTurn {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

const FIRST_BYTE_ID = 7;
const LAST_BYTE_ID = 262;
const FIRST_BPE_ID = 263;
const SPIECE_SPACE = '▁';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

export class Talk2MeTokenizer {
  readonly cfg: Talk2MeConfig;
  private readonly pieceToId: Map<string, number>;
  private readonly bpeRank: Map<string, number>;

  constructor(cfg: Talk2MeConfig) {
    this.cfg = cfg;
    this.pieceToId = new Map<string, number>();
    this.bpeRank = new Map<string, number>();

    for (let id = 0; id < cfg.pieces.length; id++) {
      const piece = cfg.pieces[id];
      this.pieceToId.set(piece, id);
      if (id >= FIRST_BPE_ID && [...piece].length >= 2) {
        this.bpeRank.set(piece, id);
      }
    }
  }

  /**
   * Normalizes text following SentencePiece `nmt_nfkc` + `add_dummy_prefix`:
   * NFKC normalization, collapsing spaces, and prefixing `▁`.
   */
  normalize(text: string): string {
    const collapsed = text.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!collapsed) return '';
    return SPIECE_SPACE + collapsed.replace(/ /g, SPIECE_SPACE);
  }

  /**
   * Encodes a single text segment into vocabulary IDs using BPE merges
   * and UTF-8 byte fallback (`<0xNN>`) for out-of-vocab characters.
   */
  encode(text: string): number[] {
    const normalized = this.normalize(text);
    if (!normalized) return [];

    // SentencePiece splits into individual characters / byte pieces before BPE merging.
    // Note: in SentencePiece BPE, <0xNN> pieces never participate in merges.
    const runs: Array<{ isByte: boolean; symbols: string[] }> = [];
    let currentNormal: string[] = [];

    const flushNormal = () => {
      if (currentNormal.length > 0) {
        runs.push({ isByte: false, symbols: currentNormal });
        currentNormal = [];
      }
    };

    for (const ch of normalized) {
      const chId = this.pieceToId.get(ch);
      if (chId !== undefined && chId >= FIRST_BPE_ID) {
        currentNormal.push(ch);
      } else {
        flushNormal();
        const bytes = utf8Encoder.encode(ch);
        const byteSymbols: string[] = [];
        for (const b of bytes) {
          byteSymbols.push(this.cfg.pieces[FIRST_BYTE_ID + b]);
        }
        runs.push({ isByte: true, symbols: byteSymbols });
      }
    }
    flushNormal();

    const ids: number[] = [];
    for (const run of runs) {
      if (run.isByte) {
        for (const sym of run.symbols) {
          ids.push(this.pieceToId.get(sym) ?? 1);
        }
        continue;
      }

      const merged = this.applyBpeMerges(run.symbols);
      for (const sym of merged) {
        ids.push(this.pieceToId.get(sym) ?? 1);
      }
    }
    return ids;
  }

  private applyBpeMerges(initialSymbols: string[]): string[] {
    const symbols = initialSymbols.slice();
    while (symbols.length >= 2) {
      let bestRank = Infinity;
      let bestIdx = -1;

      for (let i = 0; i < symbols.length - 1; i++) {
        const candidate = symbols[i] + symbols[i + 1];
        const rank = this.bpeRank.get(candidate);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestIdx = i;
        }
      }

      if (bestIdx === -1) break;

      const merged = symbols[bestIdx] + symbols[bestIdx + 1];
      let writeIdx = 0;
      for (let i = 0; i < symbols.length; i++) {
        if (i < symbols.length - 1 && symbols[i] + symbols[i + 1] === merged) {
          symbols[writeIdx++] = merged;
          i++;
        } else {
          symbols[writeIdx++] = symbols[i];
        }
      }
      symbols.length = writeIdx;
    }
    return symbols;
  }

  /**
   * Builds the fixed-length `[ctx_len]` `BigInt64Array` context tensor from dialogue
   * turns, terminating every turn with `eou_id`, keeping the trailing `ctx_len`
   * tokens, and left-padding with `pad_id` (matching `m.enc_pos.weight` right-alignment).
   */
  encodeDialogueContext(
    turns: readonly DialogueTurn[],
    padAlign: 'left' | 'right' = 'left'
  ): BigInt64Array {
    const allIds: number[] = [];
    for (const turn of turns) {
      const turnIds = this.encode(turn.text);
      if (turnIds.length === 0) continue;
      for (const id of turnIds) allIds.push(id);
      allIds.push(this.cfg.eou_id);
    }

    const ctxLen = this.cfg.ctx_len;
    const clipped = allIds.length > ctxLen ? allIds.slice(allIds.length - ctxLen) : allIds;

    const out = new BigInt64Array(ctxLen);
    out.fill(BigInt(this.cfg.pad_id));

    const offset = padAlign === 'left' ? ctxLen - clipped.length : 0;
    for (let i = 0; i < clipped.length; i++) {
      out[offset + i] = BigInt(clipped[i]);
    }
    return out;
  }

  /**
   * Decodes generated token IDs back into readable text, handling `eou_id`,
   * UTF-8 byte-fallback tokens (`<0xNN>`), and `▁` word boundaries.
   */
  decode(ids: readonly number[]): string {
    const chunks: string[] = [];
    const pendingBytes: number[] = [];

    const flushBytes = () => {
      if (pendingBytes.length > 0) {
        chunks.push(utf8Decoder.decode(new Uint8Array(pendingBytes)));
        pendingBytes.length = 0;
      }
    };

    for (const id of ids) {
      if (id === this.cfg.eou_id || id === this.cfg.pad_id) continue;
      if (id >= FIRST_BYTE_ID && id <= LAST_BYTE_ID) {
        pendingBytes.push(id - FIRST_BYTE_ID);
        continue;
      }
      flushBytes();
      const piece = this.cfg.pieces[id];
      if (piece !== undefined) chunks.push(piece);
    }
    flushBytes();

    return chunks.join('').replaceAll(SPIECE_SPACE, ' ').trim();
  }
}
