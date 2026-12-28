/**
 * bus/bm25.js
 * -----------
 * Pure JS BM25 search (k1=1.5, b=0.75). No npm dependencies.
 * Handles both Latin and CJK text.
 *
 * CROSS-LANGUAGE NOTE: This is the LOCAL fallback BM25 used by ops/mcp tools.
 * The canonical hybrid retrieval path runs in Python (retrieval/search_ranking.py,
 * jieba tokenization). The two implementations are NOT rank-aligned — different
 * tokenizers (JS unigram+bigram vs Python jieba) yield different tf/idf even with
 * matching k1/b. Do not expect identical ordering between this and the Python
 * `bm25`/`hybrid` modes; this module is intentionally a lightweight offline
 * lookup, not a mirror of the Python ranking pipeline.
 *
 * Usage:
 *   import { search } from './bm25.js';
 *   const results = search(docs, query, { topK: 10 });
 *   // docs: Array<{ id: string, text: string }>
 *   // results: Array<{ id: string, score: number }> sorted desc
 */

const K1 = 1.5;
const B  = 0.75;

// Q-HIGH-3: tokenize 缓存。同一 string 内容重复 tokenize 时复用结果。
// 上限 _TOKENIZE_MAX,超限后 FIFO 驱逐避免无界内存。
const _TOKENIZE_MAX = 1024;
const MAX_CACHED_CHARS = 4096;
const _tokenCache = new Map();

function tokenize(text) {
  if (!text) return [];
  const key = String(text);
  if (_tokenCache.has(key)) {
    return _tokenCache.get(key);
  }

  const tokens = [];
  // Latin words (lowercase, min length 2)
  const latin = key.toLowerCase().replace(/[一-鿿㐀-䶿\u{20000}-\u{2a6df}]/gu, " ");
  for (const w of latin.split(/[\s\W]+/)) {
    if (w.length >= 2) tokens.push(w);
  }

  // CJK: unigrams + bigrams
  const cjk = key.match(/[一-鿿㐀-䶿]/g) || [];
  for (let i = 0; i < cjk.length; i++) {
    tokens.push(cjk[i]);
    if (i + 1 < cjk.length) tokens.push(cjk[i] + cjk[i + 1]);
  }

  if (key.length > MAX_CACHED_CHARS) return tokens;
  if (_tokenCache.size >= _TOKENIZE_MAX) {
    // FIFO:删最早 entry (Map iteration = insertion order)
    const first = _tokenCache.keys().next().value;
    if (first !== undefined) _tokenCache.delete(first);
  }
  _tokenCache.set(key, tokens);
  return tokens;
}

// Build postings only for terms in this query. A row number, not a user ID,
// identifies a document: independent projects can reuse the same legacy ID.
function collectPostings(docs, terms) {
  let totalLength = 0;
  for (const [row, doc] of docs.entries()) {
    const tokens = tokenize(doc.text);
    totalLength += tokens.length;
    for (const token of tokens) {
      const term = terms.get(token);
      if (!term) continue;
      const last = term.postings.at(-1);
      if (last?.row === row) last.frequency++;
      else term.postings.push({ row, frequency: 1, length: tokens.length });
    }
  }
  return totalLength / docs.length;
}

/**
 * Score all docs against a query using BM25.
 * @param {Array<{id: string, text: string}>} docs
 * @param {string} query
 * @param {{ topK?: number }} [opts]
 * @returns {Array<{id: string, score: number}>}
 */
function search(docs, query, opts = {}) {
  const { topK = docs.length } = opts;
  if (!docs.length || !query || !(topK > 0)) return [];

  const terms = new Map();
  for (const token of tokenize(query)) {
    const term = terms.get(token);
    if (term) term.weight++;
    else terms.set(token, { weight: 1, postings: [] });
  }
  if (!terms.size) return [];

  const avgdl = collectPostings(docs, terms);
  const scores = new Map();
  for (const { weight, postings } of terms.values()) {
    const df = postings.length;
    if (!df) continue;
    const idf = Math.log((docs.length - df + 0.5) / (df + 0.5) + 1);
    for (const { row, frequency, length } of postings) {
      const norm = frequency * (K1 + 1) / (frequency + K1 * (1 - B + B * length / avgdl));
      scores.set(row, (scores.get(row) || 0) + weight * idf * norm);
    }
  }

  return Array.from(scores, ([row, score]) => ({ id: String(docs[row].id), score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export { tokenize, search };
