package com.shixiang.flow

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.util.Base64
import com.getcapacitor.BridgeActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipInputStream

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(WidgetBridgePlugin::class.java)
        super.onCreate(savedInstanceState)
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        intent.getStringExtra(ExactReminderReceiver.EXTRA_ITEM_ID)?.let { itemId ->
            if (itemId.isNotBlank()) {
                PendingShareStore.pendingNotificationItemId = itemId
            }
        }
        val action = intent.action ?: return
        when (action) {
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> handleShareIntent(intent)
            Intent.ACTION_VIEW -> handleViewIntent(intent)
        }
    }

    private fun handleShareIntent(intent: Intent) {
        val action = intent.action ?: return
        val payload = JSONObject()
        payload.put("target", "capture")

        intent.getStringExtra(Intent.EXTRA_TEXT)?.let { text ->
            if (text.isNotBlank()) payload.put("text", text)
        }

        val images = JSONArray()
        val uris = mutableListOf<Uri>()
        if (action == Intent.ACTION_SEND) {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.add(it) }
        } else if (action == Intent.ACTION_SEND_MULTIPLE) {
            @Suppress("DEPRECATION")
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.addAll(it) }
        }

        for ((index, uri) in uris.take(6).withIndex()) {
            readCompressedImageDataUrl(uri)?.let { dataUrl ->
                val imgObj = JSONObject()
                imgObj.put("name", "shared_${index + 1}.jpg")
                imgObj.put("mimeType", "image/jpeg")
                imgObj.put("dataUrl", dataUrl)
                images.put(imgObj)
            }
        }
        if (images.length() > 0) {
            payload.put("images", images)
        }

        if (payload.has("text") || images.length() > 0) {
            PendingShareStore.pendingPayload = payload
        }
    }

    private fun handleViewIntent(intent: Intent) {
        val uri = intent.data ?: return
        val displayName = resolveDisplayName(uri)
        val mime = (contentResolver.getType(uri) ?: intent.type ?: "").lowercase()
        val lowerName = displayName.lowercase()

        val payload = JSONObject()
        payload.put("target", "ds_chat")
        payload.put("fileName", displayName)

        val images = JSONArray()
        var textBody = ""

        when {
            mime.startsWith("image/") ||
                lowerName.endsWith(".png") ||
                lowerName.endsWith(".jpg") ||
                lowerName.endsWith(".jpeg") ||
                lowerName.endsWith(".webp") ||
                lowerName.endsWith(".bmp") -> {
                readCompressedImageDataUrl(uri)?.let { dataUrl ->
                    val imgObj = JSONObject()
                    imgObj.put("name", displayName.ifBlank { "opened_image.jpg" })
                    imgObj.put("mimeType", "image/jpeg")
                    imgObj.put("dataUrl", dataUrl)
                    images.put(imgObj)
                }
                textBody = "请结合我的个人信息，查看并提取这份图片（$displayName）中与我相关的安排或关键信息："
            }

            mime == "application/pdf" || lowerName.endsWith(".pdf") -> {
                val rendered = renderPdfPagesToImages(uri, maxPages = 4)
                for ((idx, dataUrl) in rendered.pages.withIndex()) {
                    val imgObj = JSONObject()
                    imgObj.put("name", "${displayName}_p${idx + 1}.jpg")
                    imgObj.put("mimeType", "image/jpeg")
                    imgObj.put("dataUrl", dataUrl)
                    images.put(imgObj)
                }
                textBody = if (rendered.pages.isNotEmpty()) {
                    val pageHint = if (rendered.totalPages > rendered.pages.size) {
                        "共 ${rendered.totalPages} 页，已自动转图附上前 ${rendered.pages.size} 页"
                    } else {
                        "共 ${rendered.totalPages} 页"
                    }
                    "请结合我的个人信息，核查这份 PDF 文档（$displayName，$pageHint）中与我相关的安排、时间与地点："
                } else {
                    "已打开 PDF 文件（$displayName），但暂未能渲染页面图片，请截图发给我或转交电脑版 DSH 解析。"
                }
            }

            lowerName.endsWith(".xlsx") ||
                mime.contains("spreadsheetml") -> {
                val extracted = extractXlsxText(uri)
                textBody = if (extracted.isNotBlank()) {
                    "【已打开表格：$displayName】\n请结合我的个人信息（姓名、学号等），帮我从以下表格内容中找出与我相关的全部安排：\n\n$extracted"
                } else {
                    "已打开表格（$displayName），未能提取到文本内容，可截图发给我或转交电脑版 DSH 解析。"
                }
            }

            lowerName.endsWith(".docx") ||
                mime.contains("wordprocessingml") -> {
                val extracted = extractDocxText(uri)
                textBody = if (extracted.isNotBlank()) {
                    "【已打开文档：$displayName】\n请结合我的个人信息，帮我从以下文档中核查与我相关的安排和要求：\n\n$extracted"
                } else {
                    "已打开 Word 文档（$displayName），未能提取到正文，可截图或转交电脑版 DSH 解析。"
                }
            }

            lowerName.endsWith(".pptx") ||
                mime.contains("presentationml") -> {
                val extracted = extractPptxText(uri)
                textBody = if (extracted.isNotBlank()) {
                    "【已打开演示文稿：$displayName】\n请结合我的个人信息，帮我提炼以下内容的关键要点：\n\n$extracted"
                } else {
                    "已打开 PPT（$displayName），未能提取到文字内容。"
                }
            }

            mime.startsWith("text/") ||
                mime.contains("json") ||
                mime.contains("xml") ||
                mime.contains("csv") ||
                lowerName.endsWith(".txt") ||
                lowerName.endsWith(".md") ||
                lowerName.endsWith(".csv") ||
                lowerName.endsWith(".json") ||
                lowerName.endsWith(".log") ||
                lowerName.endsWith(".html") ||
                lowerName.endsWith(".htm") -> {
                val extracted = readPlainText(uri, maxChars = 22_000)
                textBody = if (extracted.isNotBlank()) {
                    "【已打开文件：$displayName】\n请结合我的个人信息，帮我核查以下内容中与我相关的事项：\n\n$extracted"
                } else {
                    "已打开文本文件（$displayName），文件内容为空。"
                }
            }

            else -> {
                // Try image decode first in case MIME was generic application/octet-stream
                val maybeImage = readCompressedImageDataUrl(uri)
                if (maybeImage != null) {
                    val imgObj = JSONObject()
                    imgObj.put("name", displayName.ifBlank { "opened_file.jpg" })
                    imgObj.put("mimeType", "image/jpeg")
                    imgObj.put("dataUrl", maybeImage)
                    images.put(imgObj)
                    textBody = "请结合我的个人信息，查看并分析这份文件（$displayName）中与我相关的安排："
                } else {
                    textBody = "已通过其他应用打开文件「$displayName」（格式：${mime.ifBlank { "未知" }}）。暂不支持直接解析此二进制格式，建议截图发给我或交给电脑版 DSH 处理。"
                }
            }
        }

        if (textBody.isNotBlank()) {
            payload.put("text", textBody)
        }
        if (images.length() > 0) {
            payload.put("images", images)
        }

        if (payload.has("text") || images.length() > 0) {
            PendingShareStore.pendingPayload = payload
        }
    }

    private fun resolveDisplayName(uri: Uri): String {
        try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val name = cursor.getString(0)
                    if (!name.isNullOrBlank()) return name
                }
            }
        } catch (_: Exception) {
            // fallback below
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.ifBlank { "外部文件" } ?: "外部文件"
    }

    private fun readPlainText(uri: Uri, maxChars: Int): String {
        return try {
            contentResolver.openInputStream(uri)?.use { stream ->
                val raw = stream.bufferedReader(Charsets.UTF_8).readText().trim()
                if (raw.length > maxChars) {
                    raw.substring(0, maxChars) + "\n…（文档较长，已截断前 $maxChars 字）"
                } else {
                    raw
                }
            } ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun decodeXmlEntities(raw: String): String {
        return raw
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&#10;", "\n")
            .replace("&#13;", "")
    }

    private fun extractDocxText(uri: Uri): String {
        return try {
            contentResolver.openInputStream(uri)?.use { stream ->
                ZipInputStream(stream).use { zis ->
                    while (true) {
                        val entry = zis.nextEntry ?: break
                        if (entry.name == "word/document.xml") {
                            val xml = zis.readBytes().toString(Charsets.UTF_8)
                            val text = decodeXmlEntities(
                                xml
                                    .replace(Regex("</w:p>"), "\n")
                                    .replace(Regex("</w:tc>"), "\t")
                                    .replace(Regex("<[^>]+>"), "")
                            )
                                .lines()
                                .map { it.trim() }
                                .filter { it.isNotEmpty() }
                                .joinToString("\n")
                            return if (text.length > 20_000) {
                                text.substring(0, 20_000) + "\n…（已截断前 20000 字）"
                            } else {
                                text
                            }
                        }
                    }
                }
            }
            ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun extractPptxText(uri: Uri): String {
        return try {
            val slides = mutableListOf<Pair<String, String>>()
            contentResolver.openInputStream(uri)?.use { stream ->
                ZipInputStream(stream).use { zis ->
                    while (true) {
                        val entry = zis.nextEntry ?: break
                        if (entry.name.startsWith("ppt/slides/slide") && entry.name.endsWith(".xml")) {
                            val xml = zis.readBytes().toString(Charsets.UTF_8)
                            val text = decodeXmlEntities(
                                xml
                                    .replace(Regex("</a:p>"), "\n")
                                    .replace(Regex("<[^>]+>"), "")
                            )
                                .lines()
                                .map { it.trim() }
                                .filter { it.isNotEmpty() }
                                .joinToString("\n")
                            if (text.isNotEmpty()) {
                                slides.add(entry.name to text)
                            }
                        }
                    }
                }
            }
            val combined = slides
                .sortedBy { it.first }
                .mapIndexed { idx, (_, content) -> "【第 ${idx + 1} 页】\n$content" }
                .joinToString("\n\n")
            if (combined.length > 20_000) {
                combined.substring(0, 20_000) + "\n…（已截断前 20000 字）"
            } else {
                combined
            }
        } catch (_: Exception) {
            ""
        }
    }

    private fun extractXlsxText(uri: Uri): String {
        return try {
            var sharedStringsXml = ""
            val sheetXmls = mutableListOf<Pair<String, String>>()
            contentResolver.openInputStream(uri)?.use { stream ->
                ZipInputStream(stream).use { zis ->
                    while (true) {
                        val entry = zis.nextEntry ?: break
                        when {
                            entry.name == "xl/sharedStrings.xml" -> {
                                sharedStringsXml = zis.readBytes().toString(Charsets.UTF_8)
                            }
                            entry.name.startsWith("xl/worksheets/sheet") && entry.name.endsWith(".xml") -> {
                                sheetXmls.add(entry.name to zis.readBytes().toString(Charsets.UTF_8))
                            }
                        }
                    }
                }
            }

            val sharedStrings = mutableListOf<String>()
            if (sharedStringsXml.isNotEmpty()) {
                val siRegex = Regex("<si\\b[^>]*>([\\s\\S]*?)</si>")
                val tRegex = Regex("<t\\b[^>]*>([\\s\\S]*?)</t>")
                for (m in siRegex.findAll(sharedStringsXml)) {
                    val inner = m.groupValues[1]
                    val joined = tRegex.findAll(inner).joinToString("") { decodeXmlEntities(it.groupValues[1]) }
                    sharedStrings.add(joined.replace(Regex("\\s+"), " ").trim())
                }
            }

            val rowRegex = Regex("<row\\b[^>]*>([\\s\\S]*?)</row>")
            val cellRegex = Regex("<c\\b([^>]*)>([\\s\\S]*?)</c>")
            val vRegex = Regex("<v>([\\s\\S]*?)</v>")
            val inlineTRegex = Regex("<t\\b[^>]*>([\\s\\S]*?)</t>")

            val output = StringBuilder()
            for ((idx, pair) in sheetXmls.sortedBy { it.first }.withIndex()) {
                val rows = mutableListOf<String>()
                for (rowMatch in rowRegex.findAll(pair.second)) {
                    val cells = mutableListOf<String>()
                    for (cellMatch in cellRegex.findAll(rowMatch.groupValues[1])) {
                        val attrs = cellMatch.groupValues[1]
                        val body = cellMatch.groupValues[2]
                        val isShared = attrs.contains("t=\"s\"")
                        val isInline = attrs.contains("t=\"inlineStr\"")
                        val value = when {
                            isInline -> inlineTRegex.findAll(body)
                                .joinToString("") { decodeXmlEntities(it.groupValues[1]) }
                            isShared -> {
                                val idxStr = vRegex.find(body)?.groupValues?.get(1)?.trim()
                                val sIdx = idxStr?.toIntOrNull()
                                if (sIdx != null && sIdx in sharedStrings.indices) sharedStrings[sIdx] else ""
                            }
                            else -> decodeXmlEntities(vRegex.find(body)?.groupValues?.get(1)?.trim() ?: "")
                        }
                        if (value.isNotBlank()) cells.add(value.trim())
                    }
                    if (cells.isNotEmpty()) {
                        rows.add(cells.joinToString(" | "))
                    }
                    if (output.length + rows.size * 40 > 22_000) break
                }
                if (rows.isNotEmpty()) {
                    if (sheetXmls.size > 1) output.append("【工作表 ${idx + 1}】\n")
                    output.append(rows.joinToString("\n")).append("\n\n")
                }
            }
            val result = output.toString().trim()
            if (result.length > 20_000) {
                result.substring(0, 20_000) + "\n…（表格较长，已截断前 20000 字）"
            } else {
                result
            }
        } catch (_: Exception) {
            ""
        }
    }

    private data class RenderedPdf(val totalPages: Int, val pages: List<String>)

    private fun renderPdfPagesToImages(uri: Uri, maxPages: Int): RenderedPdf {
        val tempFile = File(cacheDir, "incoming_view_${System.currentTimeMillis()}.pdf")
        return try {
            contentResolver.openInputStream(uri)?.use { input ->
                tempFile.outputStream().use { output -> input.copyTo(output) }
            } ?: return RenderedPdf(0, emptyList())

            ParcelFileDescriptor.open(tempFile, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                PdfRenderer(pfd).use { renderer ->
                    val total = renderer.pageCount
                    val count = minOf(total, maxPages)
                    val urls = mutableListOf<String>()
                    for (i in 0 until count) {
                        renderer.openPage(i).use { page ->
                            val targetW = minOf(1280, maxOf(720, page.width * 2))
                            val targetH = ((targetW.toFloat() / page.width.coerceAtLeast(1)) * page.height)
                                .toInt()
                                .coerceIn(1, 2200)
                            val bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
                            val canvas = Canvas(bmp)
                            canvas.drawColor(Color.WHITE)
                            page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            val out = ByteArrayOutputStream()
                            bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
                            bmp.recycle()
                            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                            urls.add("data:image/jpeg;base64,$b64")
                        }
                    }
                    RenderedPdf(total, urls)
                }
            }
        } catch (_: Exception) {
            RenderedPdf(0, emptyList())
        } finally {
            tempFile.delete()
        }
    }

    private fun readCompressedImageDataUrl(uri: Uri): String? {
        return try {
            contentResolver.openInputStream(uri)?.use { stream ->
                val original = BitmapFactory.decodeStream(stream) ?: return null
                val maxDim = 1440
                val scale = minOf(1f, maxDim.toFloat() / maxOf(original.width, original.height))
                val bmp = if (scale < 1f) {
                    Bitmap.createScaledBitmap(
                        original,
                        (original.width * scale).toInt().coerceAtLeast(1),
                        (original.height * scale).toInt().coerceAtLeast(1),
                        true
                    )
                } else {
                    original
                }
                val out = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
                val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                "data:image/jpeg;base64,$b64"
            }
        } catch (_: Exception) {
            null
        }
    }
}
