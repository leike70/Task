package com.shixiang.flow

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.util.TimeZone

object PendingShareStore {
    @Volatile
    var pendingPayload: JSONObject? = null

    @Volatile
    var pendingNotificationItemId: String? = null
}

@CapacitorPlugin(name = "WidgetBridge")
class WidgetBridgePlugin : Plugin() {
    @PluginMethod
    fun consumePendingShare(call: PluginCall) {
        val pending = PendingShareStore.pendingPayload
        PendingShareStore.pendingPayload = null
        if (pending == null) {
            call.resolve(JSObject())
            return
        }
        try {
            call.resolve(JSObject(pending.toString()))
        } catch (_: Exception) {
            call.resolve(JSObject())
        }
    }

    @PluginMethod
    fun getNotificationDiagnostics(call: PluginCall) {
        val ctx = context
        val notificationsEnabled = NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        val canScheduleExactAlarms = ExactReminderReceiver.canUseExactAlarm(ctx)
        val canDrawOverlays = ExactReminderReceiver.canDrawOverlays(ctx)
        val systemNowMs = System.currentTimeMillis()
        val tz = TimeZone.getDefault()
        val res = JSObject()
        res.put("notificationsEnabled", notificationsEnabled)
        res.put("canScheduleExactAlarms", canScheduleExactAlarms)
        res.put("canDrawOverlays", canDrawOverlays)
        res.put("sdkInt", Build.VERSION.SDK_INT)
        res.put("systemNowMs", systemNowMs)
        res.put("timeZone", tz.id)
        res.put("nativePendingCount", ExactReminderReceiver.countActivePendingReminders(ctx))
        call.resolve(res)
    }

    @PluginMethod
    fun getSystemTime(call: PluginCall) {
        val nowMs = System.currentTimeMillis()
        val tz = TimeZone.getDefault()
        val res = JSObject()
        res.put("nowMs", nowMs)
        res.put("timeZone", tz.id)
        res.put("offsetMinutes", tz.getOffset(nowMs) / 60_000)
        call.resolve(res)
    }

    @PluginMethod
    fun showInstantNotification(call: PluginCall) {
        val ctx = context
        val id = call.getInt("id") ?: (950_100 + (System.currentTimeMillis() % 8000).toInt())
        val title = call.getString("title") ?: "Task · 即时通知测试"
        val body = call.getString("body") ?: "点击即弹出横幅提醒测试成功！"
        val itemId = call.getString("itemId")
        val shown = ExactReminderReceiver.showNotificationNow(ctx, id, title, body, itemId)
        val res = JSObject()
        res.put("ok", shown)
        res.put("systemNowMs", System.currentTimeMillis())
        call.resolve(res)
    }

    @PluginMethod
    fun scheduleExactTestNotification(call: PluginCall) {
        val ctx = context
        val delayMs = (call.getInt("delayMs") ?: 5000).coerceIn(1000, 60_000).toLong()
        val title = call.getString("title") ?: "Task · 精准定时提醒"
        val body = call.getString("body") ?: "按手机系统时间准点触发成功！"
        val nowMs = System.currentTimeMillis()
        val fireAtMs = nowMs + delayMs
        val exactUsed = ExactReminderReceiver.scheduleExactAlarm(
            ctx,
            950_001,
            fireAtMs,
            title,
            body,
            null
        )
        val res = JSObject()
        res.put("ok", true)
        res.put("exact", exactUsed)
        res.put("canDrawOverlays", ExactReminderReceiver.canDrawOverlays(ctx))
        res.put("systemNowMs", nowMs)
        res.put("fireAtMs", fireAtMs)
        call.resolve(res)
    }

    @PluginMethod
    fun setAppThemeMode(call: PluginCall) {
        val mode = call.getString("mode") ?: "system"
        val palette = call.getString("palette")
        ExactReminderReceiver.setAppThemeMode(context, mode, palette)
        call.resolve()
    }

    @PluginMethod
    fun syncExactReminders(call: PluginCall) {
        val ctx = context
        val remindersJson = call.getString("remindersJson") ?: "[]"
        val armedCount = ExactReminderReceiver.replaceScheduledReminders(ctx, remindersJson)
        val res = JSObject()
        res.put("scheduledCount", armedCount)
        res.put("systemNowMs", System.currentTimeMillis())
        res.put("exact", ExactReminderReceiver.canUseExactAlarm(ctx))
        call.resolve(res)
    }

    @PluginMethod
    fun consumePendingNotificationItem(call: PluginCall) {
        val itemId = PendingShareStore.pendingNotificationItemId
        PendingShareStore.pendingNotificationItemId = null
        val res = JSObject()
        if (!itemId.isNullOrBlank()) {
            res.put("itemId", itemId)
        }
        call.resolve(res)
    }

    @PluginMethod
    fun openNotificationSettings(call: PluginCall) {
        val ctx = context
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${ctx.packageName}")
            }
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        call.resolve()
    }

    @PluginMethod
    fun openExactAlarmSettings(call: PluginCall) {
        val ctx = context
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                data = Uri.parse("package:${ctx.packageName}")
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${ctx.packageName}")
            }
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        call.resolve()
    }

    @PluginMethod
    fun openOverlaySettings(call: PluginCall) {
        val ctx = context
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
                data = Uri.parse("package:${ctx.packageName}")
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${ctx.packageName}")
            }
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        call.resolve()
    }

    @PluginMethod
    fun pickChatFiles(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        startActivityForResult(call, intent, "handlePickedFiles")
    }

    @ActivityCallback
    private fun handlePickedFiles(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            val empty = JSObject()
            empty.put("cancelled", true)
            empty.put("files", JSArray())
            call.resolve(empty)
            return
        }

        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until minOf(clip.itemCount, 4)) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }

        if (uris.isEmpty()) {
            val empty = JSObject()
            empty.put("cancelled", true)
            empty.put("files", JSArray())
            call.resolve(empty)
            return
        }

        val appCtx = context.applicationContext
        Thread {
            try {
                val filesArr = JSArray()
                for (uri in uris.take(4)) {
                    val extracted = NativeFileExtractor.extractUriForChat(appCtx, uri)
                    filesArr.put(JSObject(extracted.toJson().toString()))
                }
                val res = JSObject()
                res.put("cancelled", false)
                res.put("files", filesArr)
                call.resolve(res)
            } catch (err: Exception) {
                call.reject("读取文件失败：${err.message ?: "未知错误"}")
            }
        }.start()
    }
}
