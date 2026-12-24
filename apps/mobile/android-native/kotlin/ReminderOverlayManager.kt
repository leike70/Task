package com.shixiang.flow

import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.widget.Toast
import androidx.core.app.NotificationManagerCompat

/**
 * Displays a true system-level bottom sheet overlay via WindowManager (TYPE_APPLICATION_OVERLAY).
 * Works reliably on top of ANY other app or the home screen on Android 10-15 without triggering
 * Background Activity Launch restrictions or OEM "background start" blocks.
 */
object ReminderOverlayManager {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeRoot: android.view.View? = null
    private var activeHolder: ReminderSheetHolder? = null
    private var activeWindowManager: WindowManager? = null
    private var currentContent: ReminderPopupContent? = null

    fun show(
        context: Context,
        id: Int,
        title: String,
        body: String,
        itemId: String?
    ): Boolean {
        val appCtx = context.applicationContext
        if (!ExactReminderReceiver.canDrawOverlays(appCtx)) {
            return false
        }
        val content = ReminderPopupContent(
            notifId = id,
            title = title,
            body = body,
            itemId = itemId
        )

        if (Looper.myLooper() == Looper.getMainLooper()) {
            return showOnMainThread(appCtx, content)
        }
        mainHandler.post {
            showOnMainThread(appCtx, content)
        }
        return true
    }

    private fun showOnMainThread(appCtx: Context, content: ReminderPopupContent): Boolean {
        return try {
            val wm = appCtx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return false
            removeActiveImmediate()

            currentContent = content
            lateinit var holder: ReminderSheetHolder
            val dismissNow = {
                holder.playExitAnimation {
                    removeActiveImmediate()
                }
            }

            holder = ReminderCardViewFactory.create(
                context = appCtx,
                handleBackKey = true,
                callbacks = object : ReminderPopupCallbacks {
                    override fun onPrimaryAction() {
                        val c = currentContent ?: content
                        cancelNotification(appCtx, c.notifId)
                        val launch = Intent(appCtx, MainActivity::class.java).apply {
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                                Intent.FLAG_ACTIVITY_SINGLE_TOP
                            if (!c.itemId.isNullOrBlank()) {
                                putExtra(ExactReminderReceiver.EXTRA_ITEM_ID, c.itemId)
                            }
                        }
                        try {
                            appCtx.startActivity(launch)
                        } catch (_: Exception) {
                            // ignore
                        }
                        dismissNow()
                    }

                    override fun onSnoozeTenMinutes() {
                        val c = currentContent ?: content
                        cancelNotification(appCtx, c.notifId)
                        val snoozeAt = System.currentTimeMillis() + 10 * 60_000L
                        val snoozeId = 940_000 + (System.currentTimeMillis() % 9_000).toInt()
                        val cleanTitle = if (c.title.startsWith("稍后提醒")) c.title else "稍后提醒 · ${c.title}"
                        ExactReminderReceiver.scheduleExactAlarm(
                            appCtx,
                            snoozeId,
                            snoozeAt,
                            cleanTitle,
                            c.body,
                            c.itemId
                        )
                        Toast.makeText(appCtx, "已设置 10 分钟后再次提醒", Toast.LENGTH_SHORT).show()
                        dismissNow()
                    }

                    override fun onDismissConfirmed() {
                        val c = currentContent ?: content
                        cancelNotification(appCtx, c.notifId)
                        dismissNow()
                    }

                    override fun onRequestClose() {
                        dismissNow()
                    }
                }
            )

            holder.bind(content)

            val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            }

            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                overlayType,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                    WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }

            wm.addView(holder.root, params)
            holder.root.requestFocus()
            activeRoot = holder.root
            activeHolder = holder
            activeWindowManager = wm

            ReminderCardViewFactory.triggerSubtleHaptic(appCtx)
            holder.playEnterAnimation()
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun cancelNotification(context: Context, notifId: Int) {
        if (notifId > 0) {
            try {
                NotificationManagerCompat.from(context).cancel(notifId)
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    fun removeActiveImmediate() {
        val root = activeRoot
        val wm = activeWindowManager
        activeRoot = null
        activeHolder = null
        activeWindowManager = null
        if (root != null && wm != null) {
            try {
                wm.removeViewImmediate(root)
            } catch (_: Exception) {
                try {
                    wm.removeView(root)
                } catch (_: Exception) {
                    // ignore
                }
            }
        }
    }
}
