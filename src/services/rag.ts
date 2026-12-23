import type { IndexedDocument, RagChunk } from '../types';
import { fetchEmbeddings } from './agent';
import { fetchLocalServerEmbeddings } from './localAi';

const CHUNK_SIZE = 1200;
const CHUNK_OVERLAP = 200;
const LOCAL_VEC_DIM = 256;

export interface RagEmbeddingOptions {
  preferLocalAi?: boolean;
  localAiProvider?: 'webgpu' | 'chrome-ai' | 'ollama';
  localServerUrl?: string;
  localEmbedModel?: string;
}

export function chunkText(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    const end = Math.min(start + CHUNK_SIZE, normalized.length);
    chunks.push(normalized.slice(start, end));
    if (end === normalized.length) break;
    start = end - CHUNK_OVERLAP;
  }
  return chunks;
}

function fnv1aHash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Computes a fast, deterministic 256-dim L2-normalized local hybrid vector
 * (words + word bigrams + character trigrams) completely offline so local RAG
 * handles partial matches, inflections, and typos with zero network dependency.
 */
export function computeLocalHybridVector(text: string): number[] {
  const vec = new Float32Array(LOCAL_VEC_DIM);
  const tokens = tokenize(text);
  if (tokens.length === 0) return [];

  const addFeature = (feat: string, weight: number) => {
    const h = fnv1aHash(feat);
    const idx = h % LOCAL_VEC_DIM;
    const sign = (h & 0x8000) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i];
    addFeature(`w:${w}`, 2.0);
    if (i + 1 < tokens.length) {
      addFeature(`b:${w}_${tokens[i + 1]}`, 1.4);
    }
    const padded = `^${w}$`;
    for (let c = 0; c <= padded.length - 3; c++) {
      addFeature(`g:${padded.slice(c, c + 3)}`, 0.45);
    }
  }

  let normSq = 0;
  for (let i = 0; i < LOCAL_VEC_DIM; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm <= 0) return [];
  const out = new Array<number>(LOCAL_VEC_DIM);
  for (let i = 0; i < LOCAL_VEC_DIM; i++) {
    out[i] = Math.round((vec[i] / norm) * 10000) / 10000;
  }
  return out;
}

export function indexDocumentText(
  name: string,
  text: string,
  sizeBytes?: number
): IndexedDocument {
  const pieces = chunkText(text);
  const chunks: RagChunk[] = pieces.map((content, idx) => ({
    id: `${name}#${idx}`,
    docName: name,
    chunkIndex: idx,
    content,
    embedding: computeLocalHybridVector(content),
  }));
  return {
    name,
    addedAt: Date.now(),
    sizeBytes: sizeBytes ?? new Blob([text]).size,
    chunks,
  };
}

/**
 * Local-first document indexing:
 * 1) Always computes instant 256-dim local hybrid vectors offline.
 * 2) If local Ollama/LM Studio is active, upgrades vectors locally via Ollama embeddings.
 * 3) Otherwise, if online and not in local-only mode, optionally upgrades with cloud embeddings.
 */
export async function indexDocumentTextAsync(
  name: string,
  text: string,
  sizeBytes?: number,
  options?: RagEmbeddingOptions
): Promise<IndexedDocument> {
  const doc = indexDocumentText(name, text, sizeBytes);
  if (doc.chunks.length === 0) return doc;

  const BATCH = 24;
  const useLocalServer =
    options?.localAiProvider === 'ollama' &&
    Boolean(options?.localServerUrl) &&
    Boolean(options?.localEmbedModel);

  for (let i = 0; i < Math.min(doc.chunks.length, 72); i += BATCH) {
    const slice = doc.chunks.slice(i, i + BATCH);
    const texts = slice.map((c) => c.content);
    let vectors: number[][] | null = null;

    if (useLocalServer) {
      vectors = await fetchLocalServerEmbeddings(
        options!.localServerUrl!,
        texts,
        options!.localEmbedModel
      );
    }

    if (!vectors && !options?.preferLocalAi && (typeof navigator === 'undefined' || navigator.onLine)) {
      vectors = await fetchEmbeddings(texts);
    }

    if (!vectors) break;
    for (let j = 0; j < slice.length; j++) {
      if (Array.isArray(vectors[j]) && vectors[j].length > 0) {
        slice[j].embedding = vectors[j];
      }
    }
  }
  return doc;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Words of 3+ letters, lowercased — ported from Nova's RagService._contentWords
 * with lightweight stopword filtering for crisp client-side retrieval.
 */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'their', 'there', 'they', 'been',
  'were', 'will', 'would', 'could', 'should', 'does', 'doing', 'done', 'just',
  'than', 'then', 'some', 'more', 'most', 'very', 'also', 'here', 'only', 'tell',
  'please', 'help', 'know', 'want', 'need', 'like', 'make',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

export interface RagHit {
  content: string;
  document: string;
  score: number;
}

function scoreChunks(
  query: string,
  documents: IndexedDocument[],
  externalQueryEmbedding: number[] | null,
  topK: number
): RagHit[] {
  if (!documents.length) return [];
  const allChunks: RagChunk[] = documents.flatMap((d) => {
    const base = [...d.chunks];
    if (Array.isArray(d.annotations) && d.annotations.length > 0) {
      const annSummary = d.annotations
        .map((a, idx) => {
          const loc = a.page ? `Page ${a.page}` : 'Excerpt';
          const quote = a.quote ? ` "${a.quote}"` : '';
          const note = a.note ? ` — Note: ${a.note}` : '';
          return `Annotation ${idx + 1} (${loc}):${quote}${note}`;
        })
        .join('\n');
      const annContent = `User PDF/document highlights and annotations for ${d.name}:\n${annSummary}`;
      base.push({
        id: `${d.name}#annotations`,
        docName: `${d.name} (Annotations)`,
        chunkIndex: d.chunks.length,
        content: annContent,
        embedding: computeLocalHybridVector(annContent),
      });
    }
    return base;
  });
  if (allChunks.length === 0) return [];

  const queryTokens = tokenize(query);
  const uniqueQuery = Array.from(new Set(queryTokens));
  const localQueryVec = computeLocalHybridVector(query);

  const df = new Map<string, number>();
  const chunkTokenMaps = allChunks.map((chunk) => {
    const tokens = tokenize(chunk.content);
    const freq = new Map<string, number>();
    for (const t of tokens) {
      freq.set(t, (freq.get(t) ?? 0) + 1);
    }
    for (const term of freq.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
    return { chunk, freq, length: Math.max(1, tokens.length) };
  });

  const N = allChunks.length;
  const scored: RagHit[] = [];

  for (const item of chunkTokenMaps) {
    let lexicalScore = 0;
    let matchedTerms = 0;
    const lowerContent = item.chunk.content.toLowerCase();
    const lowerDocName = item.chunk.docName.toLowerCase();

    for (const term of uniqueQuery) {
      const tf = item.freq.get(term) ?? 0;
      if (tf > 0) {
        matchedTerms++;
        const idf = Math.log((N + 1) / ((df.get(term) ?? 0) + 1)) + 1;
        lexicalScore += (tf / Math.sqrt(item.length)) * idf;
      } else if (lowerDocName.includes(term)) {
        matchedTerms++;
        lexicalScore += 0.45;
      } else if (term.length >= 4 && lowerContent.includes(term)) {
        matchedTerms++;
        lexicalScore += 0.25;
      }
    }

    const chunkEmb = item.chunk.embedding;
    let semanticScore = 0;
    if (chunkEmb && chunkEmb.length > 0) {
      if (externalQueryEmbedding && externalQueryEmbedding.length === chunkEmb.length) {
        semanticScore = cosineSimilarity(externalQueryEmbedding, chunkEmb);
      } else if (localQueryVec.length === chunkEmb.length) {
        semanticScore = cosineSimilarity(localQueryVec, chunkEmb);
      }
    } else if (localQueryVec.length > 0) {
      const fallbackVec = computeLocalHybridVector(item.chunk.content);
      semanticScore = cosineSimilarity(localQueryVec, fallbackVec);
    }

    const isExternalDense =
      Boolean(externalQueryEmbedding) &&
      Boolean(chunkEmb) &&
      chunkEmb!.length === externalQueryEmbedding!.length &&
      chunkEmb!.length !== LOCAL_VEC_DIM;

    const combined = isExternalDense
      ? semanticScore * 2.2 + Math.min(lexicalScore, 2.5) * 0.45
      : lexicalScore + semanticScore * 1.15;

    const semanticThreshold = isExternalDense ? 0.42 : 0.28;
    if ((matchedTerms > 0 && lexicalScore > 0.12) || semanticScore >= semanticThreshold) {
      scored.push({
        content: item.chunk.content,
        document: item.chunk.docName,
        score: combined,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

export function retrieveRelevantChunks(
  query: string,
  documents: IndexedDocument[],
  topK = 3
): RagHit[] {
  return scoreChunks(query, documents, null, topK);
}

export async function retrieveRelevantChunksAsync(
  query: string,
  documents: IndexedDocument[],
  topK = 3,
  options?: RagEmbeddingOptions
): Promise<RagHit[]> {
  if (!documents.length) return [];
  const hasDenseEmbeddings = documents.some((d) =>
    d.chunks.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0 && c.embedding.length !== LOCAL_VEC_DIM)
  );
  let queryEmbedding: number[] | null = null;

  if (hasDenseEmbeddings && query.trim().length >= 3) {
    if (options?.localAiProvider === 'ollama' && options.localServerUrl && options.localEmbedModel) {
      const localVecs = await fetchLocalServerEmbeddings(
        options.localServerUrl,
        [query.trim()],
        options.localEmbedModel
      );
      if (localVecs?.[0]?.length) {
        queryEmbedding = localVecs[0];
      }
    }
    if (!queryEmbedding && !options?.preferLocalAi && (typeof navigator === 'undefined' || navigator.onLine)) {
      const vectors = await fetchEmbeddings([query.trim()]);
      if (vectors && vectors[0] && vectors[0].length > 0) {
        queryEmbedding = vectors[0];
      }
    }
  }
  return scoreChunks(query, documents, queryEmbedding, topK);
}

export function formatRagContext(hits: RagHit[]): string {
  if (hits.length === 0) return '';
  const excerpts = hits
    .map((h, i) => `[Excerpt ${i + 1} — ${h.document}]\n${h.content}`)
    .join('\n\n');
  return (
    'Relevant excerpts from the user\'s imported documents:\n' +
    excerpts +
    '\n\nAnswer using these excerpts when relevant.'
  );
}
