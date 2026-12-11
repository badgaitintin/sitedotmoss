// src/lib/talktome/robyn-immediately.ts
import type { DialogueTurn } from './tokenizer';

const CUE_RE = /\b(cancel|instead|scratch that|switch|pushed it back|moved to|changed to|actually|rather|raised|lowered|updated|new)\b/i;
const Q_WORD_RE = /(\?|\b(what|where|who|which|when|why|how|remind|tell me|is|are|did|does)\b)/i;
const HAS_INFO_RE = /([A-Z][a-z]+|\d+|\$|-[0-9]+)/;
const LOC_MOVE_RE = /\b(walked|moved|went|headed|left)\s+to\b/i;

const ENGLISH_STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by', 'can', 'could',
  'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had', 'has',
  'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his', 'how', 'i', 'if',
  'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'me', 'more', 'most', 'my', 'myself', 'no', 'nor',
  'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out',
  'over', 'own', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'theirs',
  'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too',
  'under', 'until', 'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who',
  'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'yours', 'yourself', 'yourselves',
]);

// Extracted directly from robyn_router_clf.joblib & robyn_router_meta.json
const ROUTER_PARAMS = {
  threshold: 0.45,
  mean: [0.6363636363636364, 0.5454545454545454, 0.09090909090909091, 1.7272727272727273, 7.636363636363637, 0.23636363785375247],
  scale: [0.4810456929208346, 0.49792959773196915, 0.2874797872880344, 0.7496555682941201, 2.7723546694503467, 0.29394720587664347],
  coef: [0.6879668983378097, 1.2305951775688624, 0.14315481223047674, 0.890105772248188, -0.5199044589191943, 0.511240789614767],
  intercept: 0.5272371731226617,
};

// Extracted directly from robyn_span_ranker.joblib
const RANKER_PARAMS = {
  mean: [0.29999999950329465, 0.7333333343267441, 0.16666666666666666, 1.0, 0.3333333333333333, 0.3333333333333333],
  scale: [0.1443375655767687, 0.2553211417980085, 0.372677996249965, 1.0, 0.4714045207910317, 0.4714045207910317],
  coef: [0.11673621408284643, 1.340299618355896, 0.3887040692834896, 0.0, 0.11263372250243661, -0.5246355101059326],
  intercept: 0.10608209807371052,
};

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

function predictStandardizedLogReg(
  features: number[],
  params: { mean: number[]; scale: number[]; coef: number[]; intercept: number },
): number {
  let z = params.intercept;
  for (let i = 0; i < features.length; i++) {
    const stdVal = (features[i] - params.mean[i]) / params.scale[i];
    z += stdVal * params.coef[i];
  }
  return sigmoid(z);
}

export function shouldUseMemoryMode(turns: DialogueTurn[]): boolean {
  const hist = turns.map((t) => t.text);
  if (hist.length === 0) return false;
  const lastT = hist[hist.length - 1];
  if (hist.length <= 1 && !CUE_RE.test(lastT)) return false;

  const prevT = hist.length > 1 ? hist.slice(0, -1).join(' ') : '';
  const hasQ = Q_WORD_RE.test(lastT) ? 1.0 : 0.0;
  const hasQMark = lastT.includes('?') ? 1.0 : 0.0;
  const hasCue = CUE_RE.test(hist.join(' ')) ? 1.0 : 0.0;
  const nTurns = hist.length;
  const lastLen = lastT.trim().split(/\s+/).filter(Boolean).length;

  const lWords = new Set(lastT.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const pWords = new Set(prevT.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  let shared = 0;
  for (const w of lWords) {
    if (pWords.has(w)) shared++;
  }
  const overlap = shared / Math.max(1.0, lWords.size);

  const prob = predictStandardizedLogReg(
    [hasQ, hasQMark, hasCue, nTurns, lastLen, overlap],
    ROUTER_PARAMS,
  );
  return prob >= ROUTER_PARAMS.threshold;
}

function tokenizeTfidf(text: string): string[] {
  const rawTokens = text.toLowerCase().match(/\b\w+\b/g) ?? [];
  const unigrams = rawTokens.filter((t) => !ENGLISH_STOP_WORDS.has(t));
  const terms = [...unigrams];
  for (let i = 0; i < unigrams.length - 1; i++) {
    terms.push(`${unigrams[i]} ${unigrams[i + 1]}`);
  }
  return terms;
}

function computeTfidfCosineSims(docs: string[], query: string): number[] {
  const allDocs = [...docs, query];
  const tokenized = allDocs.map(tokenizeTfidf);
  const vocab = new Map<string, number>();
  for (const terms of tokenized) {
    for (const term of terms) {
      if (!vocab.has(term)) vocab.set(term, vocab.size);
    }
  }
  if (vocab.size === 0) return docs.map(() => 0);

  const nDocs = allDocs.length;
  const df = new Float64Array(vocab.size);
  for (const terms of tokenized) {
    const seen = new Set(terms);
    for (const term of seen) {
      const idx = vocab.get(term)!;
      df[idx] += 1;
    }
  }

  const idf = new Float64Array(vocab.size);
  for (let i = 0; i < vocab.size; i++) {
    idf[i] = Math.log((1 + nDocs) / (1 + df[i])) + 1;
  }

  const vectors = tokenized.map((terms) => {
    const vec = new Float64Array(vocab.size);
    for (const term of terms) {
      const idx = vocab.get(term)!;
      vec[idx] += 1;
    }
    let normSq = 0;
    for (let i = 0; i < vocab.size; i++) {
      if (vec[i] > 0) {
        vec[i] *= idf[i];
        normSq += vec[i] * vec[i];
      }
    }
    const norm = Math.sqrt(normSq);
    if (norm > 0) {
      for (let i = 0; i < vocab.size; i++) vec[i] /= norm;
    }
    return vec;
  });

  const qVec = vectors[vectors.length - 1];
  return docs.map((_, dIdx) => {
    const sVec = vectors[dIdx];
    let dot = 0;
    for (let i = 0; i < vocab.size; i++) dot += sVec[i] * qVec[i];
    return dot;
  });
}

export function retrieveRobynAnswer(turns: DialogueTurn[]): string {
  const hist = turns.map((t) => t.text);
  if (hist.length === 0) return '';
  const question = hist[hist.length - 1];
  const ctxTurns = hist.length > 1 ? hist.slice(0, -1) : hist;

  const sents: Array<{ turnIdx: number; text: string }> = [];
  ctxTurns.forEach((tTxt, tIdx) => {
    for (const part of tTxt.trim().split(/(?<=[.!?])\s+/)) {
      if (part.trim()) sents.push({ turnIdx: tIdx, text: part.trim() });
    }
  });
  if (sents.length === 0) return '';

  const cueIdx = ctxTurns.findIndex((t) => CUE_RE.test(t));
  const sims = computeTfidfCosineSims(
    sents.map((s) => s.text),
    question,
  );

  let bestIdx = 0;
  let bestProb = -1;
  sents.forEach((s, idx) => {
    const rec = (s.turnIdx + 1) / Math.max(1.0, ctxTurns.length);
    const ac = cueIdx >= 0 && s.turnIdx >= cueIdx ? 1.0 : 0.0;
    const hi = HAS_INFO_RE.test(s.text) ? 1.0 : 0.0;
    const mh = 0.0;
    const lm = LOC_MOVE_RE.test(s.text) ? 1.0 : 0.0;
    const prob = predictStandardizedLogReg([sims[idx], rec, ac, hi, mh, lm], RANKER_PARAMS);
    if (prob > bestProb) {
      bestProb = prob;
      bestIdx = idx;
    }
  });

  return sents[bestIdx].text;
}

export function cleanRobynChatOutput(rawText: string): string {
  let txt = rawText.replace(/([.!?])\1+/g, '$1').trim();
  if (txt && !'.!?'.includes(txt[txt.length - 1])) {
    const mEnd = txt.match(/^(.+[.!?])/);
    txt = mEnd ? mEnd[1] : `${txt}.`;
  }
  return txt;
}