import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface LocalExtractResult {
  text: string;
  pages?: number;
  method: 'local-pdf' | 'local-docx' | 'local-epub' | 'local-text';
}

const MAX_PDF_PAGES = 180;
const MAX_EXTRACTED_CHARS = 350_000;

/**
 * Extracts text from a PDF 100% locally in the browser using pdfjs-dist.
 * Zero server upload required; works completely offline.
 */
export async function extractPdfTextLocally(bytes: Uint8Array): Promise<LocalExtractResult> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const task = pdfjsLib.getDocument({ data: copy });
  const pdf = await task.promise;
  try {
    const pageLimit = Math.min(pdf.numPages, MAX_PDF_PAGES);
    const pageTexts: string[] = [];
    let totalChars = 0;

    for (let p = 1; p <= pageLimit; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const item of content.items) {
        if (!('str' in item)) continue;
        const text = item.str;
        const transform = Array.isArray(item.transform) ? item.transform : null;
        const y = transform ? Math.round(transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = text;
        } else {
          currentLine += (currentLine && text && !currentLine.endsWith(' ') ? ' ' : '') + text;
        }
        if (y !== null) lastY = y;
      }
      if (currentLine.trim()) lines.push(currentLine.trim());

      const pageBody = lines.join('\n').trim();
      if (pageBody) {
        const block = pageLimit > 1 ? `[Page ${p}]\n${pageBody}` : pageBody;
        pageTexts.push(block);
        totalChars += block.length;
        if (totalChars >= MAX_EXTRACTED_CHARS) break;
      }
    }

    return {
      text: pageTexts.join('\n\n').slice(0, MAX_EXTRACTED_CHARS),
      pages: pdf.numPages,
      method: 'local-pdf',
    };
  } finally {
    await pdf.cleanup();
    await task.destroy();
  }
}

/**
 * Extracts text from a Word .docx file 100% locally using JSZip + DOMParser.
 */
export async function extractDocxTextLocally(bytes: Uint8Array): Promise<LocalExtractResult> {
  const zip = await JSZip.loadAsync(bytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Missing word/document.xml inside DOCX archive');
  }
  const xmlStr = await docFile.async('string');
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlStr, 'application/xml');

  const paragraphs: string[] = [];
  const pNodes = xml.getElementsByTagName('*');
  for (let i = 0; i < pNodes.length; i++) {
    const node = pNodes[i];
    if (node.localName !== 'p') continue;
    let para = '';
    const descendants = node.getElementsByTagName('*');
    for (let j = 0; j < descendants.length; j++) {
      const child = descendants[j];
      if (child.localName === 't' && child.textContent) {
        para += child.textContent;
      } else if (child.localName === 'tab') {
        para += '\t';
      } else if (child.localName === 'br') {
        para += '\n';
      }
    }
    const trimmed = para.trim();
    if (trimmed) paragraphs.push(trimmed);
  }

  return {
    text: paragraphs.join('\n\n').slice(0, MAX_EXTRACTED_CHARS),
    method: 'local-docx',
  };
}

/**
 * Extracts text from an .epub book 100% locally using JSZip + DOMParser.
 */
export async function extractEpubTextLocally(bytes: Uint8Array): Promise<LocalExtractResult> {
  const zip = await JSZip.loadAsync(bytes);
  const parser = new DOMParser();

  const chapterPaths: string[] = [];
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = parser.parseFromString(await containerFile.async('string'), 'application/xml');
    const rootfile = containerXml.querySelector('rootfile');
    const opfPath = rootfile?.getAttribute('full-path');
    if (opfPath) {
      const opfFile = zip.file(opfPath);
      if (opfFile) {
        const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
        const opfXml = parser.parseFromString(await opfFile.async('string'), 'application/xml');
        const manifest = new Map<string, string>();
        opfXml.querySelectorAll('manifest > item, item').forEach((item) => {
          const id = item.getAttribute('id');
          const href = item.getAttribute('href');
          if (id && href) manifest.set(id, `${opfDir}${href}`);
        });
        opfXml.querySelectorAll('spine > itemref, itemref').forEach((ref) => {
          const idref = ref.getAttribute('idref');
          const href = idref ? manifest.get(idref) : undefined;
          if (href) chapterPaths.push(href);
        });
      }
    }
  }

  // Fallback: collect all xhtml/html files in zip if OPF spine was missing
  if (chapterPaths.length === 0) {
    zip.forEach((relPath, entry) => {
      if (!entry.dir && /\.(xhtml|html|htm)$/i.test(relPath)) {
        chapterPaths.push(relPath);
      }
    });
    chapterPaths.sort();
  }

  const sections: string[] = [];
  let totalChars = 0;
  for (const path of chapterPaths) {
    const entry = zip.file(path) ?? zip.file(decodeURIComponent(path));
    if (!entry) continue;
    const htmlStr = await entry.async('string');
    const doc = parser.parseFromString(htmlStr, 'text/html');
    doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
    const bodyText = (doc.body?.textContent ?? '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (bodyText) {
      sections.push(bodyText);
      totalChars += bodyText.length;
      if (totalChars >= MAX_EXTRACTED_CHARS) break;
    }
  }

  return {
    text: sections.join('\n\n').slice(0, MAX_EXTRACTED_CHARS),
    method: 'local-epub',
  };
}

/**
 * Extracts text from any supported document file 100% locally in the browser.
 */
export async function extractDocumentLocally(file: File): Promise<LocalExtractResult> {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';

  if (ext === 'pdf') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return extractPdfTextLocally(bytes);
  }
  if (ext === 'docx') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return extractDocxTextLocally(bytes);
  }
  if (ext === 'epub') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return extractEpubTextLocally(bytes);
  }

  const rawText = await file.text();
  if (ext === 'html' || ext === 'htm') {
    const doc = new DOMParser().parseFromString(rawText, 'text/html');
    doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
    return {
      text: (doc.body?.textContent ?? rawText).trim().slice(0, MAX_EXTRACTED_CHARS),
      method: 'local-text',
    };
  }

  return {
    text: rawText.slice(0, MAX_EXTRACTED_CHARS),
    method: 'local-text',
  };
}
