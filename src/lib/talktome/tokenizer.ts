/**
 * Talk2Me — Browser SentencePiece BPE Tokenizer & Dialogue Context Builder
 * ───────────────────────────────────────────────────────────────────────────
 * Driven by tokenizer config JSON (or SentencePiece .model binary fallback).
 * Implements `nmt_nfkc` whitespace normalization, `add_dummy_prefix` (`▁`),
 * UTF-8 byte fallback (`<0x00>`..`<0xFF>`), and greedy min-rank BPE merging.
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

/**
 * Extracts vocabulary pieces directly from a SentencePiece `.model` protobuf binary
 * in case the metadata JSON does not bundle the `pieces` array.
 */
export function parseSentencePieceModel(buffer: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buffer);
  const pieces: string[] = [];
  let pos = 0;

  const readVarint = (): number => {
    let result = 0;
    let shift = 0;
    while (pos < bytes.length) {
      const b = bytes[pos++];
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
    }
    return result >>> 0;
  };

  const skipField = (wireType: number): void => {
    if (wireType === 0) {
      readVarint();
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const len = readVarint();
      pos += len;
    } else if (wireType === 5) {
      pos += 4;
    }
  };

  while (pos < bytes.length) {
    const tag = readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x07;

    if (fieldNum === 1 && wireType === 2) {
      const msgLen = readVarint();
      const msgEnd = pos + msgLen;
      let pieceStr = '';
      while (pos < msgEnd) {
        const subTag = readVarint();
        const subField = subTag >>> 3;
        const subWire = subTag & 0x07;
        if (subField === 1 && subWire === 2) {
          const strLen = readVarint();
          pieceStr = utf8Decoder.decode(bytes.subarray(pos, pos + strLen));
          pos += strLen;
        } else {
          skipField(subWire);
        }
      }
      pieces.push(pieceStr);
      pos = msgEnd;
    } else {
      skipField(wireType);
    }
  }

  return pieces;
}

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

  normalize(text: string): string {
    const collapsed = text.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!collapsed) return '';
    return SPIECE_SPACE + collapsed.replace(/ /g, SPIECE_SPACE);
  }

  encode(text: string): number[] {
    const normalized = this.normalize(text);
    if (!normalized) return [];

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
