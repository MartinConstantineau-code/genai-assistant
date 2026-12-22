import type { IndexedDocument, RagChunk } from '../types';

const CHUNK_SIZE = 1200;
const CHUNK_OVERLAP = 200;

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
  }));
  return {
    name,
    addedAt: Date.now(),
    sizeBytes: sizeBytes ?? new Blob([text]).size,
    chunks,
  };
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

export function retrieveRelevantChunks(
  query: string,
  documents: IndexedDocument[],
  topK = 3
): RagHit[] {
  if (!documents.length) return [];
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];
  const uniqueQuery = Array.from(new Set(queryTokens));

  const allChunks = documents.flatMap((d) => d.chunks);
  if (allChunks.length === 0) return [];

  // Compute document frequency across chunks for IDF weighting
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
    let score = 0;
    let matchedTerms = 0;
    const lowerContent = item.chunk.content.toLowerCase();
    const lowerDocName = item.chunk.docName.toLowerCase();

    for (const term of uniqueQuery) {
      const tf = item.freq.get(term) ?? 0;
      if (tf > 0) {
        matchedTerms++;
        const idf = Math.log((N + 1) / ((df.get(term) ?? 0) + 1)) + 1;
        score += (tf / Math.sqrt(item.length)) * idf;
      } else if (lowerDocName.includes(term)) {
        matchedTerms++;
        score += 0.45;
      } else if (term.length >= 4 && lowerContent.includes(term)) {
        matchedTerms++;
        score += 0.25;
      }
    }

    if (matchedTerms > 0 && score > 0.12) {
      scored.push({
        content: item.chunk.content,
        document: item.chunk.docName,
        score,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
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
