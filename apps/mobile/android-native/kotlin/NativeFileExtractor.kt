package com.shixiang.flow

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipInputStream

data class ExtractedImageItem(
    val name: String,
    val mimeType: String,
    val dataUrl: String
)

data class ExtractedChatFile(
    val fileName: String,
    val mimeType: String,
    val summary: String,
    val extractedText: String,
    val images: List<ExtractedImageItem>
) {
    fun toJson(): JSONObject {
        val obj = JSONObject()
        obj.put("fileName", fileName)
        obj.put("mimeType", mimeType)
        obj.put("summary", summary)
        if (extractedText.isNotBlank()) {
            obj.put("extractedText", extractedText)
        }
        if (images.isNotEmpty()) {
            val arr = JSONArray()
            for (img in images) {
                val imgObj = JSONObject()
                imgObj.put("name", img.name)
                imgObj.put("mimeType", img.mimeType)
                imgObj.put("dataUrl", img.dataUrl)
                arr.put(imgObj)
            }
            obj.put("images", arr)
        }
        return obj
    }
}

object NativeFileExtractor {
    private data class RenderedPdf(val totalPages: Int, val pages: List<String>)

    fun extractUriForChat(context: Context, uri: Uri, hintMime: String? = null): ExtractedChatFile {
        val displayName = resolveDisplayName(context, uri)
        val mime = (context.contentResolver.getType(uri) ?: hintMime ?: "").lowercase()
        val lowerName = displayName.lowercase()

        return when {
            mime.startsWith("image/") ||
                lowerName.endsWith(".png") ||
                lowerName.endsWith(".jpg") ||
                lowerName.endsWith(".jpeg") ||
                lowerName.endsWith(".webp") ||
                lowerName.endsWith(".bmp") -> {
                val dataUrl = readCompressedImageDataUrl(context, uri)
                val imgs = if (dataUrl != null) {
                    listOf(ExtractedImageItem(displayName.ifBlank { "image.jpg" }, "image/jpeg", dataUrl))
                } else {
                    emptyList()
                }
                ExtractedChatFile(
                    fileName = displayName,
                    mimeType = mime.ifBlank { "image/jpeg" },
                    summary = if (imgs.isNotEmpty()) "图片" else "图片读取失败",
                    extractedText = "",
                    images = imgs
                )
            }

            mime == "application/pdf" || lowerName.endsWith(".pdf") -> {
                val rendered = renderPdfPagesToImages(context, uri, maxPages = 4)
                val imgs = rendered.pages.mapIndexed { idx, dataUrl ->
                    ExtractedImageItem("${displayName}_p${idx + 1}.jpg", "image/jpeg", dataUrl)
                }
                val summary = if (imgs.isNotEmpty()) {
                    if (rendered.totalPages > imgs.size) {
                        "PDF · 共 ${rendered.totalPages} 页（已转前 ${imgs.size} 页）"
                    } else {
                        "PDF · ${rendered.totalPages} 页"
                    }
                } else {
                    "PDF（未能渲染页面）"
                }
                val fallbackText = if (imgs.isEmpty()) {
                    "（PDF 文件 $displayName 暂未能直接渲染页面，请截图发给我或交给电脑版 DSH 解析。）"
                } else {
                    ""
                }
                ExtractedChatFile(
                    fileName = displayName,
                    mimeType = "application/pdf",
                    summary = summary,
                    extractedText = fallbackText,
                    images = imgs
                )
            }

            lowerName.endsWith(".xlsx") || mime.contains("spreadsheetml") -> {
                val extracted = extractXlsxText(context, uri)
                ExtractedChatFile(
                    fileName = displayName,
                    mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    summary = if (extracted.isNotBlank()) "表格 · ${formatCharCount(extracted.length)}" else "表格（未提取到文字）",
                    extractedText = extracted,
                    images = emptyList()
                )
            }

            lowerName.endsWith(".docx") || mime.contains("wordprocessingml") -> {
                val extracted = extractDocxText(context, uri)
                ExtractedChatFile(
                    fileName = displayName,
                    mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    summary = if (extracted.isNotBlank()) "Word · ${formatCharCount(extracted.length)}" else "Word（未提取到正文）",
                    extractedText = extracted,
                    images = emptyList()
                )
            }

            lowerName.endsWith(".pptx") || mime.contains("presentationml") -> {
                val extracted = extractPptxText(context, uri)
                ExtractedChatFile(
                    fileName = displayName,
                    mimeType = "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                    summary = if (extracted.isNotBlank()) "PPT · ${formatCharCount(extracted.length)}" else "PPT（未提取到文字）",
                    extractedText = extracted,
                    images = emptyList()
                )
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
                lowerName.endsWith(".htm") ||
                lowerName.endsWith(".xml") ||
                lowerName.endsWith(".yaml") ||
                lowerName.endsWith(".yml") ||
                lowerName.endsWith(".py") ||
                lowerName.endsWith(".js") ||
                lowerName.endsWith(".ts") ||
                lowerName.endsWith(".java") ||
                lowerName.endsWith(".kt") ||
                lowerName.endsWith(".c") ||
                lowerName.endsWith(".cpp") -> {
                val extracted = readPlainText(context, uri, maxChars = 22_000)
                ExtractedChatFile(
                    fileName = displayName,
                    mimeType = mime.ifBlank { "text/plain" },
                    summary = if (extracted.isNotBlank()) "文本 · ${formatCharCount(extracted.length)}" else "空文本文件",
                    extractedText = extracted,
                    images = emptyList()
                )
            }

            else -> {
                val maybeImage = readCompressedImageDataUrl(context, uri)
                if (maybeImage != null) {
                    ExtractedChatFile(
                        fileName = displayName,
                        mimeType = "image/jpeg",
                        summary = "图片",
                        extractedText = "",
                        images = listOf(ExtractedImageItem(displayName.ifBlank { "file.jpg" }, "image/jpeg", maybeImage))
                    )
                } else {
                    val maybeText = tryReadUtf8TextFallback(context, uri)
                    if (maybeText.isNotBlank()) {
                        ExtractedChatFile(
                            fileName = displayName,
                            mimeType = mime.ifBlank { "text/plain" },
                            summary = "文本 · ${formatCharCount(maybeText.length)}",
                            extractedText = maybeText,
                            images = emptyList()
                        )
                    } else {
                        ExtractedChatFile(
                            fileName = displayName,
                            mimeType = mime.ifBlank { "application/octet-stream" },
                            summary = "暂不支持直接解析此二进制格式",
                            extractedText = "（文件「$displayName」格式为 ${mime.ifBlank { "未知二进制" }}，手机端暂不支持直接解析，建议转为 PDF/docx/xlsx/图片或交给电脑版 DSH 处理。）",
                            images = emptyList()
                        )
                    }
                }
            }
        }
    }

    private fun formatCharCount(len: Int): String {
        return if (len >= 1000) {
            String.format("%.1fk 字", len / 1000.0)
        } else {
            "$len 字"
        }
    }

    fun resolveDisplayName(context: Context, uri: Uri): String {
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val name = cursor.getString(0)
                    if (!name.isNullOrBlank()) return name
                }
            }
        } catch (_: Exception) {
            // fallback below
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.ifBlank { "文件" } ?: "文件"
    }

    private fun readPlainText(context: Context, uri: Uri, maxChars: Int): String {
        return try {
            context.contentResolver.openInputStream(uri)?.use { stream ->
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

    private fun tryReadUtf8TextFallback(context: Context, uri: Uri): String {
        return try {
            context.contentResolver.openInputStream(uri)?.use { stream ->
                val buf = ByteArray(65536)
                val read = stream.read(buf)
                if (read <= 0) return ""
                // Reject binary files containing NUL bytes
                var nulCount = 0
                for (i in 0 until read) {
                    if (buf[i].toInt() == 0) nulCount++
                }
                if (nulCount > 0) return ""
                String(buf, 0, read, Charsets.UTF_8).trim().take(20_000)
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

    private fun extractDocxText(context: Context, uri: Uri): String {
        return try {
            context.contentResolver.openInputStream(uri)?.use { stream ->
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

    private fun extractPptxText(context: Context, uri: Uri): String {
        return try {
            val slides = mutableListOf<Pair<String, String>>()
            context.contentResolver.openInputStream(uri)?.use { stream ->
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

    private fun extractXlsxText(context: Context, uri: Uri): String {
        return try {
            var sharedStringsXml = ""
            val sheetXmls = mutableListOf<Pair<String, String>>()
            context.contentResolver.openInputStream(uri)?.use { stream ->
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

    private fun renderPdfPagesToImages(context: Context, uri: Uri, maxPages: Int): RenderedPdf {
        val tempFile = File(context.cacheDir, "chat_pdf_${System.currentTimeMillis()}.pdf")
        return try {
            context.contentResolver.openInputStream(uri)?.use { input ->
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

    fun readCompressedImageDataUrl(context: Context, uri: Uri): String? {
        return try {
            context.contentResolver.openInputStream(uri)?.use { stream ->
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
