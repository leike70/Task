package com.shixiang.flow

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import com.getcapacitor.BridgeActivity
import org.json.JSONArray
import org.json.JSONObject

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
            NativeFileExtractor.readCompressedImageDataUrl(this, uri)?.let { dataUrl ->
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
        val extracted = NativeFileExtractor.extractUriForChat(this, uri, intent.type)

        val payload = JSONObject()
        payload.put("target", "ds_chat")
        payload.put("fileName", extracted.fileName)
        payload.put(
            "text",
            "请结合我的个人信息，核查这份文件（${extracted.fileName}）中与我相关的安排或关键信息："
        )

        val files = JSONArray()
        files.put(extracted.toJson())
        payload.put("files", files)

        if (extracted.images.isNotEmpty()) {
            val images = JSONArray()
            for (img in extracted.images) {
                val imgObj = JSONObject()
                imgObj.put("name", img.name)
                imgObj.put("mimeType", img.mimeType)
                imgObj.put("dataUrl", img.dataUrl)
                images.put(imgObj)
            }
            payload.put("images", images)
        }

        PendingShareStore.pendingPayload = payload
    }
}
