package ca.dutiva.nova.ui

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.Base64
import androidx.compose.foundation.Canvas as ComposeCanvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ca.dutiva.nova.data.NovaAnnotation
import ca.dutiva.nova.data.NovaConversation
import ca.dutiva.nova.data.NovaDocument
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val ANDROID_ANN_COLORS = listOf(
    "amber" to 0xFFD97706.toInt(),
    "teal" to 0xFF006A60.toInt(),
    "rose" to 0xFFE11D48.toInt(),
    "sky" to 0xFF0284C7.toInt(),
)

private fun annStrokeInt(color: String): Int =
    ANDROID_ANN_COLORS.firstOrNull { it.first == color }?.second ?: 0xFFD97706.toInt()

private fun annFillInt(color: String): Int {
    val rgb = annStrokeInt(color) and 0x00FFFFFF
    return 0x4D000000 or rgb
}

private fun slugifyPdfName(raw: String): String =
    raw.substringBeforeLast('.')
        .replace(Regex("[^a-zA-Z0-9]+"), "-")
        .trim('-')
        .lowercase()
        .ifBlank { "nova-export" }

private fun savePdfDocument(context: Context, pdfDoc: PdfDocument, filename: String): Result<String> {
    return runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, filename)
                put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create PDF in Downloads")
            resolver.openOutputStream(uri)?.use { out ->
                pdfDoc.writeTo(out)
            } ?: throw IllegalStateException("Could not open PDF stream")
            "Downloads/$filename"
        } else {
            val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS) ?: context.filesDir
            val outFile = File(dir, filename)
            FileOutputStream(outFile).use { pdfDoc.writeTo(it) }
            outFile.name
        }
    }
}

private fun makeLayout(text: String, paint: TextPaint, width: Int): StaticLayout {
    return StaticLayout.Builder.obtain(text, 0, text.length, paint, width.coerceAtLeast(40))
        .setAlignment(Layout.Alignment.ALIGN_NORMAL)
        .setLineSpacing(2f, 1.15f)
        .setIncludePad(false)
        .build()
}

/**
 * Local-first native Android PDF export for any Nova conversation (100% offline).
 */
suspend fun exportConversationToPdf(
    context: Context,
    conversation: NovaConversation,
    assistantName: String,
): Result<String> = withContext(Dispatchers.IO) {
    val pdfDoc = PdfDocument()
    try {
        val pageW = 612
        val pageH = 792
        val marginX = 44f
        val contentW = (pageW - marginX * 2).toInt()
        val topY = 48f
        val bottomY = pageH - 48f

        var pageNum = 1
        var page = pdfDoc.startPage(PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create())
        var canvas = page.canvas
        var y = topY

        val accentPaint = Paint().apply { color = 0xFF006A60.toInt() }
        val dividerPaint = Paint().apply { color = 0xFFDCE4E1.toInt(); strokeWidth = 1f }
        val codeBgPaint = Paint().apply { color = 0xFFF4F7F6.toInt() }
        val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF141E1C.toInt()
            textSize = 18f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        val metaPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF5C6C68.toInt()
            textSize = 9.5f
        }
        val roleUserPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF232D34.toInt()
            textSize = 10.5f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        val roleAiPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF006A60.toInt()
            textSize = 10.5f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        val bodyPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF1E2624.toInt()
            textSize = 10.2f
        }
        val codePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF202A28.toInt()
            textSize = 8.6f
            typeface = Typeface.MONOSPACE
        }

        fun drawFooter(c: Canvas, num: Int) {
            c.drawLine(marginX, pageH - 34f, pageW - marginX, pageH - 34f, dividerPaint)
            c.drawText("Nova · ${conversation.title.take(42)}", marginX, pageH - 20f, metaPaint)
            val label = "Page $num"
            c.drawText(label, pageW - marginX - metaPaint.measureText(label), pageH - 20f, metaPaint)
        }

        fun nextPage() {
            drawFooter(canvas, pageNum)
            pdfDoc.finishPage(page)
            pageNum++
            page = pdfDoc.startPage(PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create())
            canvas = page.canvas
            y = topY
        }

        fun ensureSpace(needed: Float) {
            if (y + needed > bottomY) nextPage()
        }

        fun drawStaticLayout(text: String, paint: TextPaint, left: Float = marginX, width: Int = contentW) {
            val layout = makeLayout(text, paint, width)
            if (y + layout.height <= bottomY) {
                canvas.save()
                canvas.translate(left, y)
                layout.draw(canvas)
                canvas.restore()
                y += layout.height
            } else {
                // Paginate line-by-line cleanly
                for (i in 0 until layout.lineCount) {
                    val lineH = (layout.getLineBottom(i) - layout.getLineTop(i)).toFloat()
                    ensureSpace(lineH + 4f)
                    val lineText = text.substring(layout.getLineStart(i), layout.getLineEnd(i)).trimEnd('\n')
                    canvas.drawText(lineText, left, y - paint.ascent(), paint)
                    y += lineH
                }
            }
        }

        // Top accent bar & header
        canvas.drawRect(0f, 0f, pageW.toFloat(), 6f, accentPaint)
        drawStaticLayout(conversation.title.ifBlank { "Conversation" }, titlePaint)
        y += 6f
        val dateFmt = SimpleDateFormat("MMM d, yyyy h:mm a", Locale.getDefault())
        canvas.drawText(
            "Exported ${dateFmt.format(Date())} · ${conversation.messages.size} messages · $assistantName",
            marginX,
            y - metaPaint.ascent(),
            metaPaint,
        )
        y += 20f
        canvas.drawLine(marginX, y, pageW - marginX, y, dividerPaint)
        y += 16f

        conversation.messages.forEachIndexed { idx, msg ->
            ensureSpace(44f)
            val isUser = msg.role == "user"
            val speaker = if (isUser) "You" else assistantName
            val rolePaint = if (isUser) roleUserPaint else roleAiPaint
            canvas.drawText(speaker, marginX, y - rolePaint.ascent(), rolePaint)
            if (msg.createdAt > 0L) {
                val ts = dateFmt.format(Date(msg.createdAt))
                canvas.drawText(ts, pageW - marginX - metaPaint.measureText(ts), y - metaPaint.ascent(), metaPaint)
            }
            y += 18f

            // Optional embedded image
            if (!msg.imageDataUrl.isNullOrBlank()) {
                val bmp = runCatching {
                    val b64 = msg.imageDataUrl.substringAfter(",", msg.imageDataUrl)
                    val bytes = Base64.decode(b64, Base64.DEFAULT)
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                }.getOrNull()
                if (bmp != null && bmp.width > 0 && bmp.height > 0) {
                    val scale = minOf(320f / bmp.width, 220f / bmp.height, 1f)
                    val dw = bmp.width * scale
                    val dh = bmp.height * scale
                    ensureSpace(dh + 10f)
                    canvas.drawBitmap(bmp, null, RectF(marginX, y, marginX + dw, y + dh), null)
                    bmp.recycle()
                    y += dh + 10f
                }
            }

            // Parse fenced code blocks vs prose
            val regex = Regex("```([a-zA-Z0-9+#._-]*)\\n([\\s\\S]*?)```")
            var cursor = 0
            val full = msg.text
            for (match in regex.findAll(full)) {
                if (match.range.first > cursor) {
                    val prose = full.substring(cursor, match.range.first).trim()
                    if (prose.isNotEmpty()) {
                        drawStaticLayout(prose, bodyPaint)
                        y += 6f
                    }
                }
                val codeText = match.groupValues[2].trimEnd('\n')
                val codeLayout = makeLayout(codeText, codePaint, contentW - 20)
                if (y + codeLayout.height + 16f <= bottomY) {
                    canvas.drawRoundRect(
                        RectF(marginX, y, pageW - marginX, y + codeLayout.height + 14f),
                        6f,
                        6f,
                        codeBgPaint,
                    )
                    canvas.save()
                    canvas.translate(marginX + 10f, y + 7f)
                    codeLayout.draw(canvas)
                    canvas.restore()
                    y += codeLayout.height + 20f
                } else {
                    drawStaticLayout(codeText, codePaint, marginX + 10f, contentW - 20)
                    y += 8f
                }
                cursor = match.range.last + 1
            }
            if (cursor < full.length) {
                val tail = full.substring(cursor).trim()
                if (tail.isNotEmpty()) {
                    drawStaticLayout(tail, bodyPaint)
                    y += 6f
                }
            }

            if (msg.sources.isNotEmpty()) {
                ensureSpace(16f)
                drawStaticLayout("Sources: ${msg.sources.joinToString(", ")}", metaPaint)
                y += 4f
            }

            if (idx < conversation.messages.lastIndex) {
                y += 6f
                ensureSpace(14f)
                canvas.drawLine(marginX, y, pageW - marginX, y, dividerPaint)
                y += 14f
            }
        }

        drawFooter(canvas, pageNum)
        pdfDoc.finishPage(page)

        val filename = "${slugifyPdfName(conversation.title)}.pdf"
        savePdfDocument(context, pdfDoc, filename)
    } catch (err: Exception) {
        Result.failure(err)
    } finally {
        pdfDoc.close()
    }
}

/**
 * Local-first native Android annotated PDF export (burns page highlights & pins onto rendered PDF pages
 * + appends an Annotations Summary page, or exports annotated text documents as PDF).
 */
suspend fun exportAnnotatedDocumentToPdf(
    context: Context,
    document: NovaDocument,
    pdfFile: File?,
): Result<String> = withContext(Dispatchers.IO) {
    val outDoc = PdfDocument()
    try {
        var pageCounter = 0

        if (pdfFile != null && pdfFile.exists()) {
            ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                PdfRenderer(pfd).use { renderer ->
                    for (i in 0 until renderer.pageCount) {
                        renderer.openPage(i).use { srcPage ->
                            val w = srcPage.width
                            val h = srcPage.height
                            val scale = minOf(2f, 1400f / maxOf(w, h).coerceAtLeast(1))
                            val bw = (w * scale).toInt().coerceAtLeast(1)
                            val bh = (h * scale).toInt().coerceAtLeast(1)
                            val bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
                            bmp.eraseColor(android.graphics.Color.WHITE)
                            srcPage.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)

                            // Paint page annotations
                            val c = Canvas(bmp)
                            val pageAnns = document.annotations.filter { it.page == i + 1 }
                            pageAnns.forEach { ann ->
                                val idxNum = document.annotations.indexOf(ann) + 1
                                val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                                    color = annStrokeInt(ann.color)
                                    style = Paint.Style.STROKE
                                    strokeWidth = maxOf(2f, bw * 0.0025f)
                                }
                                val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                                    color = annFillInt(ann.color)
                                    style = Paint.Style.FILL
                                }
                                val pinBg = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                                    color = annStrokeInt(ann.color)
                                    style = Paint.Style.FILL
                                }
                                val pinTxt = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                                    color = android.graphics.Color.WHITE
                                    textAlign = Paint.Align.CENTER
                                    textSize = maxOf(14f, bw * 0.015f)
                                    typeface = Typeface.DEFAULT_BOLD
                                }
                                if (ann.kind == "highlight" && ann.x != null && ann.y != null && ann.width != null && ann.height != null) {
                                    val rect = RectF(
                                        ann.x * bw,
                                        ann.y * bh,
                                        (ann.x + ann.width) * bw,
                                        (ann.y + ann.height) * bh,
                                    )
                                    c.drawRect(rect, fill)
                                    c.drawRect(rect, stroke)
                                } else if (ann.x != null && ann.y != null) {
                                    val r = maxOf(12f, bw * 0.015f)
                                    val cx = ann.x * bw
                                    val cy = ann.y * bh
                                    c.drawCircle(cx, cy, r, pinBg)
                                    c.drawText(idxNum.toString(), cx, cy + r * 0.35f, pinTxt)
                                }
                            }

                            pageCounter++
                            val outPage = outDoc.startPage(PdfDocument.PageInfo.Builder(w, h, pageCounter).create())
                            outPage.canvas.drawBitmap(bmp, null, RectF(0f, 0f, w.toFloat(), h.toFloat()), null)
                            bmp.recycle()
                            outDoc.finishPage(outPage)
                        }
                    }
                }
            }
        }

        // Append Annotations Summary (and body if no PDF file existed)
        if (pageCounter == 0 || document.annotations.isNotEmpty()) {
            val pw = 612
            val ph = 792
            val mx = 44f
            val cw = (pw - mx * 2).toInt()
            pageCounter++
            var summaryPage = outDoc.startPage(PdfDocument.PageInfo.Builder(pw, ph, pageCounter).create())
            var canvas = summaryPage.canvas
            var y = 48f

            val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xFF141E1C.toInt()
                textSize = 16f
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            }
            val headerPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xFF006A60.toInt()
                textSize = 10f
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            }
            val bodyPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xFF1E2624.toInt()
                textSize = 10f
            }

            fun checkSpace(needed: Float) {
                if (y + needed > ph - 48f) {
                    outDoc.finishPage(summaryPage)
                    pageCounter++
                    summaryPage = outDoc.startPage(PdfDocument.PageInfo.Builder(pw, ph, pageCounter).create())
                    canvas = summaryPage.canvas
                    y = 48f
                }
            }

            val heading = if (pdfFile != null && pdfFile.exists()) "Annotations — ${document.name}" else document.name
            val tLayout = makeLayout(heading, titlePaint, cw)
            canvas.save(); canvas.translate(mx, y); tLayout.draw(canvas); canvas.restore()
            y += tLayout.height + 16f

            document.annotations.forEachIndexed { idx, ann ->
                val loc = if (ann.page != null) "Page ${ann.page}" else "Excerpt"
                val lineHeader = "#${idx + 1} · $loc · ${ann.color.replaceFirstChar { it.uppercase() }}"
                val detail = listOfNotNull(
                    ann.quote?.let { "\"$it\"" },
                    ann.note.takeIf { it.isNotBlank() },
                ).joinToString("\n").ifBlank { "(Highlight)" }
                val dLayout = makeLayout(detail, bodyPaint, cw - 12)
                checkSpace(dLayout.height + 32f)
                canvas.drawText(lineHeader, mx, y - headerPaint.ascent(), headerPaint)
                y += 15f
                canvas.save(); canvas.translate(mx + 8f, y); dLayout.draw(canvas); canvas.restore()
                y += dLayout.height + 14f
            }

            if (pdfFile == null || !pdfFile.exists()) {
                checkSpace(30f)
                canvas.drawText("Document Content", mx, y - headerPaint.ascent(), headerPaint)
                y += 18f
                val bodyLayout = makeLayout(document.content.take(24_000), bodyPaint, cw)
                for (i in 0 until bodyLayout.lineCount) {
                    val lh = (bodyLayout.getLineBottom(i) - bodyLayout.getLineTop(i)).toFloat()
                    checkSpace(lh + 4f)
                    val s = document.content.substring(bodyLayout.getLineStart(i), bodyLayout.getLineEnd(i)).trimEnd('\n')
                    canvas.drawText(s, mx, y - bodyPaint.ascent(), bodyPaint)
                    y += lh
                }
            }

            outDoc.finishPage(summaryPage)
        }

        val filename = "${slugifyPdfName(document.name)}-annotated.pdf"
        savePdfDocument(context, outDoc, filename)
    } catch (err: Exception) {
        Result.failure(err)
    } finally {
        outDoc.close()
    }
}

/**
 * Interactive Android native PDF page renderer + tap-to-annotate pane using PdfRenderer.
 */
@Composable
fun NovaPdfAnnotationPane(
    pdfFile: File,
    annotations: List<NovaAnnotation>,
    activePage: Int,
    onPageChange: (Int) -> Unit,
    onAddAnnotation: (NovaAnnotation) -> Unit,
) {
    var pageCount by remember(pdfFile) { mutableIntStateOf(0) }
    var renderedBitmap by remember { mutableStateOf<ImageBitmap?>(null) }
    var aspectRatio by remember { mutableStateOf(0.77f) }
    var selectedColor by remember { mutableStateOf("amber") }
    var toolKind by remember { mutableStateOf("note") } // "note" | "highlight"
    var pendingPt by remember { mutableStateOf<Pair<Float, Float>?>(null) }
    var noteDraft by remember { mutableStateOf("") }

    LaunchedEffect(pdfFile, activePage) {
        val result = withContext(Dispatchers.IO) {
            runCatching {
                ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                    PdfRenderer(pfd).use { renderer ->
                        val total = renderer.pageCount
                        val idx = (activePage - 1).coerceIn(0, (total - 1).coerceAtLeast(0))
                        renderer.openPage(idx).use { page ->
                            val ratio = if (page.height > 0) page.width.toFloat() / page.height.toFloat() else 0.77f
                            val scale = minOf(2f, 1100f / maxOf(page.width, page.height).coerceAtLeast(1))
                            val bw = (page.width * scale).toInt().coerceAtLeast(1)
                            val bh = (page.height * scale).toInt().coerceAtLeast(1)
                            val bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
                            bmp.eraseColor(android.graphics.Color.WHITE)
                            page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            Triple(total, ratio, bmp.asImageBitmap())
                        }
                    }
                }
            }.getOrNull()
        }
        if (result != null) {
            pageCount = result.first
            aspectRatio = result.second
            renderedBitmap = result.third
        }
    }

    val pageAnns = remember(annotations, activePage) {
        annotations.filter { it.page == activePage }
    }

    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        // Controls row: tool, colors, pagination
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                FilterChip(
                    selected = toolKind == "highlight",
                    onClick = { toolKind = "highlight" },
                    label = { Text("Highlight", fontSize = 11.sp) },
                )
                FilterChip(
                    selected = toolKind == "note",
                    onClick = { toolKind = "note" },
                    label = { Text("Pin note", fontSize = 11.sp) },
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    enabled = activePage > 1,
                    onClick = { onPageChange((activePage - 1).coerceAtLeast(1)) },
                ) { Icon(Icons.Default.ChevronLeft, contentDescription = "Previous page") }
                Text(
                    if (pageCount > 0) "$activePage/$pageCount" else "—",
                    style = MaterialTheme.typography.labelMedium,
                )
                IconButton(
                    enabled = activePage < pageCount,
                    onClick = { onPageChange((activePage + 1).coerceAtMost(pageCount.coerceAtLeast(1))) },
                ) { Icon(Icons.Default.ChevronRight, contentDescription = "Next page") }
            }
        }

        // Color selector
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                "Tap page to place:",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            ANDROID_ANN_COLORS.forEach { (key, hex) ->
                val active = selectedColor == key
                Box(
                    modifier = Modifier
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(Color(hex))
                        .border(
                            width = if (active) 2.5.dp else 0.dp,
                            color = if (active) MaterialTheme.colorScheme.onSurface else Color.Transparent,
                            shape = CircleShape,
                        )
                        .clickable { selectedColor = key }
                )
            }
        }

        // Inline composer when user taps the PDF page
        pendingPt?.let { (nx, ny) ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                OutlinedTextField(
                    value = noteDraft,
                    onValueChange = { noteDraft = it },
                    placeholder = { Text("Note for p.$activePage…") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                Button(
                    onClick = {
                        val ann = if (toolKind == "highlight") {
                            NovaAnnotation(
                                id = "ann_${System.currentTimeMillis()}",
                                kind = "highlight",
                                color = selectedColor,
                                page = activePage,
                                x = (nx - 0.14f).coerceIn(0f, 0.72f),
                                y = (ny - 0.025f).coerceIn(0f, 0.94f),
                                width = 0.28f,
                                height = 0.05f,
                                note = noteDraft.trim(),
                            )
                        } else {
                            NovaAnnotation(
                                id = "ann_${System.currentTimeMillis()}",
                                kind = "note",
                                color = selectedColor,
                                page = activePage,
                                x = nx,
                                y = ny,
                                note = noteDraft.trim(),
                            )
                        }
                        onAddAnnotation(ann)
                        pendingPt = null
                        noteDraft = ""
                    },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                ) { Text("Save", fontSize = 12.sp) }
                TextButton(onClick = { pendingPt = null; noteDraft = "" }) { Text("Cancel", fontSize = 12.sp) }
            }
        }

        // Rendered PDF page with annotations overlay
        val bmp = renderedBitmap
        if (bmp != null) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                contentAlignment = Alignment.TopCenter,
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(aspectRatio.coerceIn(0.5f, 1.8f))
                        .clip(RoundedCornerShape(8.dp))
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp))
                        .pointerInput(activePage, toolKind, selectedColor) {
                            detectTapGestures { offset ->
                                val nx = (offset.x / size.width.toFloat()).coerceIn(0f, 1f)
                                val ny = (offset.y / size.height.toFloat()).coerceIn(0f, 1f)
                                pendingPt = nx to ny
                                noteDraft = ""
                            }
                        }
                ) {
                    Image(
                        bitmap = bmp,
                        contentDescription = "PDF page $activePage",
                        contentScale = ContentScale.FillBounds,
                        modifier = Modifier.fillMaxSize(),
                    )
                    ComposeCanvas(modifier = Modifier.fillMaxSize()) {
                        pageAnns.forEach { ann ->
                            val strokeCol = Color(annStrokeInt(ann.color))
                            val fillCol = Color(annFillInt(ann.color))
                            if (ann.kind == "highlight" && ann.x != null && ann.y != null && ann.width != null && ann.height != null) {
                                val topLeft = Offset(ann.x * size.width, ann.y * size.height)
                                val sz = Size(ann.width * size.width, ann.height * size.height)
                                drawRect(color = fillCol, topLeft = topLeft, size = sz)
                                drawRect(color = strokeCol, topLeft = topLeft, size = sz, style = Stroke(width = 2.5f))
                            } else if (ann.x != null && ann.y != null) {
                                val center = Offset(ann.x * size.width, ann.y * size.height)
                                drawCircle(color = Color.White, radius = 14f, center = center)
                                drawCircle(color = strokeCol, radius = 11f, center = center)
                            }
                        }
                        pendingPt?.let { (nx, ny) ->
                            val col = Color(annStrokeInt(selectedColor))
                            drawCircle(color = col, radius = 12f, center = Offset(nx * size.width, ny * size.height))
                        }
                    }
                }
            }
        } else {
            Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                Text("Rendering PDF page…", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
