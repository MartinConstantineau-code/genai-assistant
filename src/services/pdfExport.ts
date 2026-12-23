import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { AnnotationColor, Conversation, DocumentAnnotation, IndexedDocument } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const ANNOTATION_COLORS: Record<
  AnnotationColor,
  { label: string; fillRgba: string; strokeHex: string; badgeBg: string; badgeText: string }
> = {
  amber: {
    label: 'Amber',
    fillRgba: 'rgba(245, 158, 11, 0.30)',
    strokeHex: '#D97706',
    badgeBg: '#FEF3C7',
    badgeText: '#92400E',
  },
  teal: {
    label: 'Teal',
    fillRgba: 'rgba(0, 106, 96, 0.25)',
    strokeHex: '#006A60',
    badgeBg: '#CCFBF1',
    badgeText: '#115E59',
  },
  rose: {
    label: 'Rose',
    fillRgba: 'rgba(225, 29, 72, 0.24)',
    strokeHex: '#E11D48',
    badgeBg: '#FFE4E6',
    badgeText: '#9F1239',
  },
  sky: {
    label: 'Sky',
    fillRgba: 'rgba(2, 132, 199, 0.24)',
    strokeHex: '#0284C7',
    badgeBg: '#E0F2FE',
    badgeText: '#075985',
  },
};

function sanitizePdfText(input: string): string {
  // jsPDF's built-in Helvetica/Courier fonts support Latin-1 cleanly; normalize
  // smart punctuation and strip unsupported surrogates/emojis so PDFs stay crisp.
  return input
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, ' -- ')
    .replace(/\u2013/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/\u2022/g, '-')
    .replace(/[^\x09\x0A\x20-\xFF]/g, '');
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~(.+?)~~/g, '$1');
}

function slugifyFilename(name: string): string {
  return (
    name
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'nova-export'
  );
}

interface ParsedBlock {
  type: 'heading' | 'code' | 'bullet' | 'quote' | 'paragraph';
  text: string;
  language?: string;
  level?: number;
}

function parseMarkdownBlocks(raw: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = line.match(/^```([a-zA-Z0-9+#._-]*)\s*$/);
    if (fence) {
      const language = fence[1] || 'code';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].startsWith('```')) i++;
      blocks.push({ type: 'code', language, text: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length,
        text: stripInlineMarkdown(heading[2].trim()),
      });
      i++;
      continue;
    }

    const bullet = line.match(/^\s*([-*+]|\d+\.)\s+(.+)$/);
    if (bullet) {
      blocks.push({
        type: 'bullet',
        text: `${bullet[1].endsWith('.') ? bullet[1] : '-'} ${stripInlineMarkdown(bullet[2].trim())}`,
      });
      i++;
      continue;
    }

    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      blocks.push({
        type: 'quote',
        text: stripInlineMarkdown(quote[1].trim()),
      });
      i++;
      continue;
    }

    // Collect contiguous paragraph lines
    const para: string[] = [line.trim()];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('```') &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i])
    ) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'paragraph', text: stripInlineMarkdown(para.join(' ')) });
  }

  return blocks;
}

function loadImageDimensions(
  dataUrl: string
): Promise<{ width: number; height: number; format: 'JPEG' | 'PNG' } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const format = dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
        resolve({ width: img.naturalWidth, height: img.naturalHeight, format });
      } else {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function addPageFooters(doc: jsPDF, footerTitle: string): void {
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const safeTitle = sanitizePdfText(footerTitle).slice(0, 64);

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(220, 228, 225);
    doc.setLineWidth(0.5);
    doc.line(44, pageH - 36, pageW - 44, pageH - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(110, 125, 120);
    doc.text(safeTitle, 44, pageH - 22);
    doc.text(`Page ${p} of ${totalPages}`, pageW - 44, pageH - 22, { align: 'right' });
  }
}

/**
 * Exports a Nova conversation to a clean, multi-page, locally generated PDF file.
 * Works 100% offline with formatted code blocks, images, citations, and pagination.
 */
export async function exportConversationAsPdf(
  conversation: Conversation,
  assistantName = 'Nova'
): Promise<void> {
  const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'portrait' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 44;
  const maxW = pageW - marginX * 2;
  const topY = 46;
  const bottomLimit = pageH - 52;
  let y = topY;

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomLimit) {
      doc.addPage();
      y = topY;
    }
  };

  // Top accent strip
  doc.setFillColor(0, 106, 96);
  doc.rect(0, 0, pageW, 6, 'F');

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(20, 30, 28);
  const titleLines = doc.splitTextToSize(sanitizePdfText(conversation.title || 'Conversation'), maxW);
  doc.text(titleLines, marginX, y);
  y += titleLines.length * 22 + 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(92, 108, 104);
  const metaLine = sanitizePdfText(
    `Exported ${new Date().toLocaleString()}  ·  ${conversation.messages.length} message${conversation.messages.length === 1 ? '' : 's'}  ·  Assistant: ${assistantName}`
  );
  doc.text(metaLine, marginX, y);
  y += 14;

  // Optional custom chat instructions box
  if (conversation.instructions?.trim()) {
    const instrLines = doc.splitTextToSize(
      sanitizePdfText(`Instructions: ${conversation.instructions.trim()}`),
      maxW - 18
    );
    const boxH = instrLines.length * 12.5 + 14;
    ensureSpace(boxH + 8);
    doc.setFillColor(242, 248, 246);
    doc.setDrawColor(210, 224, 220);
    doc.roundedRect(marginX, y, maxW, boxH, 6, 6, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(65, 85, 80);
    doc.text(instrLines, marginX + 9, y + 14);
    y += boxH + 10;
  }

  doc.setDrawColor(214, 224, 220);
  doc.setLineWidth(0.75);
  doc.line(marginX, y, pageW - marginX, y);
  y += 18;

  if (conversation.messages.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(10.5);
    doc.setTextColor(110, 125, 120);
    doc.text('No messages in this conversation yet.', marginX, y);
  }

  for (let mIdx = 0; mIdx < conversation.messages.length; mIdx++) {
    const m = conversation.messages[mIdx];
    const isUser = m.role === 'user';
    const speaker = isUser ? 'You' : assistantName || 'Nova';
    const timeStr = m.createdAt ? new Date(m.createdAt).toLocaleString() : '';

    ensureSpace(44);

    // Role header bar
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    if (isUser) {
      doc.setTextColor(35, 45, 52);
    } else {
      doc.setTextColor(0, 106, 96);
    }
    doc.text(sanitizePdfText(speaker), marginX, y);

    if (timeStr) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(120, 134, 130);
      doc.text(sanitizePdfText(timeStr), pageW - marginX, y, { align: 'right' });
    }
    y += 15;

    // Optional embedded image
    if (m.imageDataUrl) {
      const dims = await loadImageDimensions(m.imageDataUrl);
      if (dims) {
        const maxImgW = Math.min(maxW, 340);
        const maxImgH = 240;
        const scale = Math.min(maxImgW / dims.width, maxImgH / dims.height, 1);
        const drawW = dims.width * scale;
        const drawH = dims.height * scale;
        ensureSpace(drawH + 12);
        try {
          doc.addImage(m.imageDataUrl, dims.format, marginX, y, drawW, drawH);
          y += drawH + 10;
        } catch {
          // Skip unsupported image encoding gracefully
        }
      }
    }

    // Message markdown blocks
    const blocks = parseMarkdownBlocks(m.text || '');
    for (const block of blocks) {
      const clean = sanitizePdfText(block.text);
      if (!clean.trim()) continue;

      if (block.type === 'code') {
        doc.setFont('courier', 'normal');
        doc.setFontSize(8.5);
        const codeLines = clean
          .split('\n')
          .flatMap((ln) => doc.splitTextToSize(ln || ' ', maxW - 20) as string[]);
        const lineH = 11.5;
        let offset = 0;

        while (offset < codeLines.length) {
          const avail = bottomLimit - y - 24;
          if (avail < 36) {
            doc.addPage();
            y = topY;
          }
          const maxFit = Math.max(2, Math.floor((bottomLimit - y - 22) / lineH));
          const slice = codeLines.slice(offset, offset + maxFit);
          const headerH = offset === 0 ? 15 : 6;
          const boxH = headerH + slice.length * lineH + 10;

          doc.setFillColor(244, 247, 246);
          doc.setDrawColor(214, 224, 220);
          doc.roundedRect(marginX, y, maxW, boxH, 5, 5, 'FD');

          if (offset === 0) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.5);
            doc.setTextColor(95, 112, 108);
            doc.text(sanitizePdfText((block.language || 'code').toLowerCase()), marginX + 10, y + 11);
          }

          doc.setFont('courier', 'normal');
          doc.setFontSize(8.5);
          doc.setTextColor(32, 42, 40);
          let cy = y + headerH + 9;
          for (const ln of slice) {
            doc.text(ln, marginX + 10, cy);
            cy += lineH;
          }
          y += boxH + 8;
          offset += slice.length;
        }
        continue;
      }

      if (block.type === 'heading') {
        const size = block.level === 1 ? 13 : block.level === 2 ? 11.5 : 10.5;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(size);
        doc.setTextColor(22, 32, 30);
        const wrapped = doc.splitTextToSize(clean, maxW) as string[];
        ensureSpace(wrapped.length * (size + 4) + 6);
        doc.text(wrapped, marginX, y);
        y += wrapped.length * (size + 4) + 5;
        continue;
      }

      if (block.type === 'bullet') {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.setTextColor(32, 40, 38);
        const wrapped = doc.splitTextToSize(clean, maxW - 14) as string[];
        for (const ln of wrapped) {
          ensureSpace(14);
          doc.text(ln, marginX + 12, y);
          y += 13.5;
        }
        y += 2;
        continue;
      }

      if (block.type === 'quote') {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(9.5);
        doc.setTextColor(80, 96, 92);
        const wrapped = doc.splitTextToSize(clean, maxW - 18) as string[];
        ensureSpace(wrapped.length * 13 + 4);
        doc.text(wrapped, marginX + 14, y);
        y += wrapped.length * 13 + 5;
        continue;
      }

      // Paragraph
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(30, 38, 36);
      const wrapped = doc.splitTextToSize(clean, maxW) as string[];
      for (const ln of wrapped) {
        ensureSpace(14);
        doc.text(ln, marginX, y);
        y += 14;
      }
      y += 5;
    }

    // Cited document / web sources
    const sourceLabels: string[] = [];
    if (m.sources && m.sources.length > 0) {
      sourceLabels.push(`Documents: ${m.sources.join(', ')}`);
    }
    if (m.webSources && m.webSources.length > 0) {
      sourceLabels.push(
        `Web: ${m.webSources.map((s) => s.title || s.url).slice(0, 4).join(', ')}`
      );
    }
    if (sourceLabels.length > 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(0, 106, 96);
      const srcLines = doc.splitTextToSize(sanitizePdfText(sourceLabels.join('  ·  ')), maxW) as string[];
      ensureSpace(srcLines.length * 11 + 6);
      doc.text(srcLines, marginX, y);
      y += srcLines.length * 11 + 6;
    }

    // Divider between messages
    if (mIdx < conversation.messages.length - 1) {
      y += 6;
      ensureSpace(14);
      doc.setDrawColor(232, 238, 236);
      doc.setLineWidth(0.5);
      doc.line(marginX, y, pageW - marginX, y);
      y += 14;
    }
  }

  addPageFooters(doc, `Nova · ${conversation.title || 'Conversation'}`);
  doc.save(`${slugifyFilename(conversation.title || 'nova-chat')}.pdf`);
}

function paintAnnotationsOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pageAnnotations: DocumentAnnotation[],
  indexMap: Map<string, number>
): void {
  for (const ann of pageAnnotations) {
    const palette = ANNOTATION_COLORS[ann.color] ?? ANNOTATION_COLORS.amber;
    if (
      ann.kind === 'highlight' &&
      typeof ann.x === 'number' &&
      typeof ann.y === 'number' &&
      typeof ann.width === 'number' &&
      typeof ann.height === 'number'
    ) {
      const rx = ann.x * width;
      const ry = ann.y * height;
      const rw = ann.width * width;
      const rh = ann.height * height;

      ctx.save();
      ctx.fillStyle = palette.fillRgba;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = palette.strokeHex;
      ctx.lineWidth = Math.max(1.5, width * 0.002);
      ctx.strokeRect(rx, ry, rw, rh);

      const num = indexMap.get(ann.id);
      if (num && ann.note.trim()) {
        const r = Math.max(9, width * 0.012);
        ctx.beginPath();
        ctx.arc(rx + rw, ry, r, 0, Math.PI * 2);
        ctx.fillStyle = palette.strokeHex;
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `bold ${Math.round(r * 1.1)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(num), rx + rw, ry + 0.5);
      }
      ctx.restore();
    } else if (
      ann.kind === 'note' &&
      typeof ann.x === 'number' &&
      typeof ann.y === 'number'
    ) {
      const px = ann.x * width;
      const py = ann.y * height;
      const r = Math.max(11, width * 0.014);
      const num = indexMap.get(ann.id) ?? 1;

      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = palette.strokeHex;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold ${Math.round(r * 1.05)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(num), px, py + 0.5);
      ctx.restore();
    }
  }
}

/**
 * Exports an annotated PDF (burning highlights and numbered sticky notes directly onto
 * rendered PDF pages + appending an Annotations Summary page) or exports any annotated
 * text document as a formatted PDF.
 */
export async function exportAnnotatedDocumentAsPdf(
  document: IndexedDocument,
  pdfBytes: Uint8Array | null
): Promise<void> {
  const annotations = document.annotations ?? [];
  const indexMap = new Map<string, number>();
  annotations.forEach((a, i) => indexMap.set(a.id, i + 1));

  let outDoc: jsPDF | null = null;

  if (pdfBytes && pdfBytes.byteLength > 0) {
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const loadingTask = pdfjsLib.getDocument({ data: copy });
    const pdf = await loadingTask.promise;

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const renderScale = Math.min(2.0, 1500 / Math.max(baseViewport.width, baseViewport.height));
      const viewport = page.getViewport({ scale: renderScale });

      const canvas = window.document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      const pageAnns = annotations.filter((a) => a.page === pageNum);
      if (pageAnns.length > 0) {
        paintAnnotationsOnCanvas(ctx, canvas.width, canvas.height, pageAnns, indexMap);
      }

      const orientation = baseViewport.width > baseViewport.height ? 'landscape' : 'portrait';
      if (!outDoc) {
        outDoc = new jsPDF({
          unit: 'pt',
          format: [baseViewport.width, baseViewport.height],
          orientation,
        });
      } else {
        outDoc.addPage([baseViewport.width, baseViewport.height], orientation);
      }

      const imgData = canvas.toDataURL('image/jpeg', 0.9);
      outDoc.addImage(imgData, 'JPEG', 0, 0, baseViewport.width, baseViewport.height);
    }
    await pdf.cleanup();
    await loadingTask.destroy();
  }

  // Append Annotations Summary (or create full PDF for text-only documents)
  const needsTextDoc = !outDoc;
  if (!outDoc) {
    outDoc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'portrait' });
  } else if (annotations.length > 0) {
    outDoc.addPage('letter', 'portrait');
  }

  if (needsTextDoc || annotations.length > 0) {
    const pageW = outDoc.internal.pageSize.getWidth();
    const pageH = outDoc.internal.pageSize.getHeight();
    const marginX = 44;
    const maxW = pageW - marginX * 2;
    let y = 50;

    const ensureSpace = (needed: number) => {
      if (y + needed > pageH - 52) {
        outDoc!.addPage('letter', 'portrait');
        y = 50;
      }
    };

    outDoc.setFillColor(0, 106, 96);
    outDoc.rect(0, 0, pageW, 6, 'F');

    outDoc.setFont('helvetica', 'bold');
    outDoc.setFontSize(16);
    outDoc.setTextColor(20, 30, 28);
    outDoc.text(
      sanitizePdfText(
        needsTextDoc ? document.name : `Annotations — ${document.name}`
      ),
      marginX,
      y
    );
    y += 20;

    outDoc.setFont('helvetica', 'normal');
    outDoc.setFontSize(9.5);
    outDoc.setTextColor(95, 110, 105);
    outDoc.text(
      sanitizePdfText(
        `${annotations.length} annotation${annotations.length === 1 ? '' : 's'}  ·  Exported ${new Date().toLocaleString()}`
      ),
      marginX,
      y
    );
    y += 18;

    if (annotations.length > 0) {
      outDoc.setFont('helvetica', 'bold');
      outDoc.setFontSize(11);
      outDoc.setTextColor(0, 106, 96);
      outDoc.text('Saved Highlights & Notes', marginX, y);
      y += 16;

      for (let i = 0; i < annotations.length; i++) {
        const ann = annotations[i];
        const palette = ANNOTATION_COLORS[ann.color] ?? ANNOTATION_COLORS.amber;
        const headerText = sanitizePdfText(
          `#${i + 1}  ·  ${ann.page ? `Page ${ann.page}` : 'Document excerpt'}  ·  ${palette.label} ${ann.kind === 'note' ? 'sticky note' : 'highlight'}`
        );
        const quoteLines = ann.quote
          ? (outDoc.splitTextToSize(sanitizePdfText(`"${ann.quote}"`), maxW - 18) as string[])
          : [];
        const noteLines = ann.note
          ? (outDoc.splitTextToSize(sanitizePdfText(ann.note), maxW - 18) as string[])
          : [];

        const boxH =
          22 +
          (quoteLines.length > 0 ? quoteLines.length * 12.5 + 4 : 0) +
          (noteLines.length > 0 ? noteLines.length * 13 + 4 : 0) +
          8;
        ensureSpace(boxH + 8);

        outDoc.setFillColor(248, 250, 249);
        outDoc.setDrawColor(218, 226, 223);
        outDoc.roundedRect(marginX, y, maxW, boxH, 5, 5, 'FD');

        let innerY = y + 15;
        outDoc.setFont('helvetica', 'bold');
        outDoc.setFontSize(9);
        outDoc.setTextColor(0, 106, 96);
        outDoc.text(headerText, marginX + 10, innerY);
        innerY += 14;

        if (quoteLines.length > 0) {
          outDoc.setFont('helvetica', 'italic');
          outDoc.setFontSize(9.5);
          outDoc.setTextColor(70, 84, 80);
          outDoc.text(quoteLines, marginX + 10, innerY);
          innerY += quoteLines.length * 12.5 + 4;
        }

        if (noteLines.length > 0) {
          outDoc.setFont('helvetica', 'normal');
          outDoc.setFontSize(10);
          outDoc.setTextColor(24, 32, 30);
          outDoc.text(noteLines, marginX + 10, innerY);
        }

        y += boxH + 10;
      }
    }

    if (needsTextDoc) {
      y += 8;
      ensureSpace(30);
      outDoc.setFont('helvetica', 'bold');
      outDoc.setFontSize(11);
      outDoc.setTextColor(24, 32, 30);
      outDoc.text('Document Content', marginX, y);
      y += 16;

      outDoc.setFont('helvetica', 'normal');
      outDoc.setFontSize(10);
      outDoc.setTextColor(35, 44, 42);
      const bodyText = sanitizePdfText(document.chunks.map((c) => c.content).join('\n\n'));
      const lines = outDoc.splitTextToSize(bodyText, maxW) as string[];
      for (const ln of lines) {
        ensureSpace(14);
        outDoc.text(ln, marginX, y);
        y += 14;
      }
    }
  }

  outDoc.save(`${slugifyFilename(document.name)}-annotated.pdf`);
}
