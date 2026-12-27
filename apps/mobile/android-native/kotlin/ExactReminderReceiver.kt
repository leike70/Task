package com.shixiang.flow

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

class ExactReminderReceiver : BroadcastReceiver() {
    companion object {
        const val REMINDER_CHANNEL_ID = "shixiang_reminders_v2"
        const val ACTION_FIRE_REMINDER = "com.shixiang.flow.ACTION_FIRE_EXACT_REMINDER"
        const val EXTRA_NOTIF_ID = "extra_notif_id"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_BODY = "extra_body"
        const val EXTRA_ITEM_ID = "extra_item_id"
        const val EXTRA_FIRE_TOKEN = "extra_fire_token"

        private const val PREFS_NAME = "shixiang_exact_reminders_prefs"
        private const val KEY_REMINDERS_JSON = "reminders_json"
        private const val KEY_APP_THEME_MODE = "app_theme_mode"
        private const val KEY_APP_PALETTE = "app_palette"
        private val firedTokens = HashSet<String>()
        private val mainHandler = Handler(Looper.getMainLooper())

        fun setAppThemeMode(context: Context, mode: String, palette: String? = null) {
            val normalized = when (mode.lowercase()) {
                "light" -> "light"
                "dark" -> "dark"
                else -> "system"
            }
            val editor = context.applicationContext
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_APP_THEME_MODE, normalized)
            if (!palette.isNullOrBlank()) {
                editor.putString(KEY_APP_PALETTE, palette.lowercase())
            }
            editor.apply()
        }

        fun getAppThemeMode(context: Context): String {
            return context.applicationContext
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_APP_THEME_MODE, "system") ?: "system"
        }

        fun getAppPalette(context: Context): String {
            return context.applicationContext
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_APP_PALETTE, "classic") ?: "classic"
        }

        private fun claimFireToken(token: String?): Boolean {
            if (token.isNullOrBlank()) return true
            synchronized(firedTokens) {
                if (firedTokens.contains(token)) return false
                if (firedTokens.size > 64) firedTokens.clear()
                firedTokens.add(token)
                return true
            }
        }

        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(REMINDER_CHANNEL_ID) != null) return

            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val audioAttr = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()

            val channel = NotificationChannel(
                REMINDER_CHANNEL_ID,
                "日程与待办精准提醒",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "按手机系统时间准点弹出横幅与响铃提醒"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 220, 120, 220)
                enableLights(true)
                lightColor = 0xFF0B57D0.toInt()
                setSound(soundUri, audioAttr)
                lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(channel)
        }

        private fun pendingFlags(): Int {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
        }

        fun canDrawOverlays(context: Context): Boolean {
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)
        }

        fun isDeviceLocked(context: Context): Boolean {
            return try {
                val km = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
                km?.isKeyguardLocked == true
            } catch (_: Exception) {
                false
            }
        }

        fun isAppInForeground(context: Context): Boolean {
            return try {
                val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
                val processes = am.runningAppProcesses ?: return false
                processes.any {
                    it.processName == context.packageName &&
                        it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
                }
            } catch (_: Exception) {
                false
            }
        }

        fun buildPopupIntent(
            context: Context,
            id: Int,
            title: String,
            body: String,
            itemId: String? = null
        ): Intent {
            return Intent(context, ReminderPopupActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_NO_ANIMATION
                putExtra(EXTRA_NOTIF_ID, id)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_BODY, body)
                if (!itemId.isNullOrBlank()) {
                    putExtra(EXTRA_ITEM_ID, itemId)
                }
            }
        }

        fun launchPopupIfAllowed(
            context: Context,
            id: Int,
            title: String,
            body: String,
            itemId: String? = null
        ): Boolean {
            val appCtx = context.applicationContext
            val locked = isDeviceLocked(appCtx)
            val overlayGranted = canDrawOverlays(appCtx)

            // 1. Unlocked + overlay permission -> draw directly over ANY app or launcher via WindowManager.
            // This completely bypasses Android 10-15 Background Activity Launch & OEM background-start blocks!
            if (!locked && overlayGranted) {
                val shownOverlay = ReminderOverlayManager.show(appCtx, id, title, body, itemId)
                if (shownOverlay) return true
            }

            // 2. Fallback: foreground activity OR lockscreen / overlay-granted activity launch
            if (!isAppInForeground(appCtx) && !overlayGranted) {
                return false
            }
            return try {
                val popupIntent = buildPopupIntent(appCtx, id, title, body, itemId)
                appCtx.startActivity(popupIntent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @SuppressLint("MissingPermission")
        fun showNotificationNow(
            context: Context,
            id: Int,
            title: String,
            body: String,
            itemId: String? = null
        ): Boolean {
            ensureChannel(context)
            val nmCompat = NotificationManagerCompat.from(context)
            val notificationsAllowed = nmCompat.areNotificationsEnabled()

            val popupIntent = buildPopupIntent(context, id, title, body, itemId)
            val popupPending = PendingIntent.getActivity(
                context,
                id + 2_000_000,
                popupIntent,
                pendingFlags()
            )

            var notified = false
            if (notificationsAllowed) {
                val launchIntent = Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                    if (!itemId.isNullOrBlank()) {
                        putExtra(EXTRA_ITEM_ID, itemId)
                    }
                }
                val contentPending = PendingIntent.getActivity(
                    context,
                    id,
                    launchIntent,
                    pendingFlags()
                )

                val notification = NotificationCompat.Builder(context, REMINDER_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_shixiang)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setAutoCancel(true)
                    .setWhen(System.currentTimeMillis())
                    .setShowWhen(true)
                    .setContentIntent(contentPending)
                    .setFullScreenIntent(popupPending, true)
                    .build()

                notified = try {
                    nmCompat.notify(id, notification)
                    true
                } catch (_: SecurityException) {
                    false
                }
            }

            val popupLaunched = launchPopupIfAllowed(context, id, title, body, itemId)
            return notified || popupLaunched
        }

        fun canUseExactAlarm(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
            return am.canScheduleExactAlarms()
        }

        fun scheduleExactAlarm(
            context: Context,
            id: Int,
            triggerAtMillis: Long,
            title: String,
            body: String,
            itemId: String? = null
        ): Boolean {
            ensureChannel(context)
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
            val appCtx = context.applicationContext
            val token = "$id:$triggerAtMillis"
            val delayMs = triggerAtMillis - System.currentTimeMillis()

            // Android's AlarmManager enforces a 5000ms MIN_FUTURITY floor.
            // For short delays (<= 15s, e.g. 3s test), fire via main Looper Handler at exact ms,
            // while keeping AlarmClock as a deduplicated backup if the process is killed.
            if (delayMs in 1L..15_000L) {
                mainHandler.postDelayed({
                    if (claimFireToken(token)) {
                        showNotificationNow(appCtx, id, title, body, itemId)
                    }
                }, delayMs)
            }

            val fireIntent = Intent(context, ExactReminderReceiver::class.java).apply {
                action = ACTION_FIRE_REMINDER
                putExtra(EXTRA_NOTIF_ID, id)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_BODY, body)
                putExtra(EXTRA_FIRE_TOKEN, token)
                if (!itemId.isNullOrBlank()) {
                    putExtra(EXTRA_ITEM_ID, itemId)
                }
            }
            val pending = PendingIntent.getBroadcast(context, id, fireIntent, pendingFlags())

            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                if (!itemId.isNullOrBlank()) {
                    putExtra(EXTRA_ITEM_ID, itemId)
                }
            }
            val showPending = PendingIntent.getActivity(context, id + 1_000_000, launchIntent, pendingFlags())

            val exactAllowed = canUseExactAlarm(context)
            try {
                if (exactAllowed) {
                    // AlarmClock bypasses Doze, App Standby, and OEM batching — fires on the exact system clock ms
                    val info = AlarmManager.AlarmClockInfo(triggerAtMillis, showPending)
                    am.setAlarmClock(info, pending)
                    return true
                }
            } catch (_: SecurityException) {
                // Fall through to inexact allowWhileIdle
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pending)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerAtMillis, pending)
            }
            return false
        }

        fun cancelAlarmById(context: Context, id: Int) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val fireIntent = Intent(context, ExactReminderReceiver::class.java).apply {
                action = ACTION_FIRE_REMINDER
            }
            val pending = PendingIntent.getBroadcast(
                context,
                id,
                fireIntent,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                } else {
                    PendingIntent.FLAG_NO_CREATE
                }
            )
            if (pending != null) {
                am.cancel(pending)
                pending.cancel()
            }
        }

        fun replaceScheduledReminders(context: Context, remindersJson: String): Int {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val prevRaw = prefs.getString(KEY_REMINDERS_JSON, "[]") ?: "[]"
            try {
                val prevArr = JSONArray(prevRaw)
                for (i in 0 until prevArr.length()) {
                    val obj = prevArr.optJSONObject(i) ?: continue
                    val oldId = obj.optInt("id", -1)
                    if (oldId > 0) cancelAlarmById(context, oldId)
                }
            } catch (_: Exception) {
                // ignore malformed previous list
            }

            val nowMs = System.currentTimeMillis()
            val nextArr = try {
                JSONArray(remindersJson)
            } catch (_: Exception) {
                JSONArray()
            }

            val activeStored = JSONArray()
            var armed = 0
            for (i in 0 until nextArr.length()) {
                val obj = nextArr.optJSONObject(i) ?: continue
                val id = obj.optInt("id", -1)
                val fireAt = obj.optLong("fireAt", 0L)
                val title = obj.optString("title", "事项提醒")
                val body = obj.optString("body", "")
                val itemId = obj.optString("itemId", "").takeIf { it.isNotBlank() }
                if (id <= 0 || fireAt <= nowMs + 1000L) continue

                scheduleExactAlarm(context, id, fireAt, title, body, itemId)
                activeStored.put(
                    JSONObject().apply {
                        put("id", id)
                        put("fireAt", fireAt)
                        put("title", title)
                        put("body", body)
                        if (itemId != null) put("itemId", itemId)
                    }
                )
                armed++
            }

            prefs.edit().putString(KEY_REMINDERS_JSON, activeStored.toString()).apply()
            return armed
        }

        fun countActivePendingReminders(context: Context): Int {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_REMINDERS_JSON, "[]") ?: "[]"
            val nowMs = System.currentTimeMillis()
            return try {
                val arr = JSONArray(raw)
                var count = 0
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    if (obj.optLong("fireAt", 0L) > nowMs) count++
                }
                count
            } catch (_: Exception) {
                0
            }
        }

        fun rearmStoredReminders(context: Context) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_REMINDERS_JSON, "[]") ?: "[]"
            replaceScheduledReminders(context, raw)
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        when (action) {
            ACTION_FIRE_REMINDER -> {
                val token = intent.getStringExtra(EXTRA_FIRE_TOKEN)
                if (!claimFireToken(token)) return
                val id = intent.getIntExtra(EXTRA_NOTIF_ID, (System.currentTimeMillis() % 100_000).toInt())
                val title = intent.getStringExtra(EXTRA_TITLE) ?: "事项提醒"
                val body = intent.getStringExtra(EXTRA_BODY) ?: "设定的提醒时间已到"
                val itemId = intent.getStringExtra(EXTRA_ITEM_ID)
                showNotificationNow(context, id, title, body, itemId)
            }
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> {
                rearmStoredReminders(context)
            }
        }
    }
}
