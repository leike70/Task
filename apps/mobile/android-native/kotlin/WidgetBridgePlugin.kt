package com.shixiang.flow

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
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
        val systemNowMs = System.currentTimeMillis()
        val tz = TimeZone.getDefault()
        val res = JSObject()
        res.put("notificationsEnabled", notificationsEnabled)
        res.put("canScheduleExactAlarms", canScheduleExactAlarms)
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
        res.put("systemNowMs", nowMs)
        res.put("fireAtMs", fireAtMs)
        call.resolve(res)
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
}
