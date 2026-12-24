package com.shixiang.flow

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat

/**
 * Fallback & lockscreen reminder popup Activity using the exact same Material 3 card UI
 * as ReminderOverlayManager (consistent theme & design inside and outside the app).
 */
class ReminderPopupActivity : AppCompatActivity() {
    private var content = ReminderPopupContent(
        notifId = -1,
        title = "事项提醒",
        body = "设定的提醒时间已到",
        itemId = null
    )
    private lateinit var holder: ReminderSheetHolder

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureLockscreenWindow()
        readIntentExtras(intent)

        holder = ReminderCardViewFactory.create(
            context = this,
            handleBackKey = false,
            callbacks = object : ReminderPopupCallbacks {
                override fun onPrimaryAction() {
                    openTaskDetail()
                }

                override fun onSnoozeTenMinutes() {
                    snoozeTenMinutes()
                }

                override fun onDismissConfirmed() {
                    cancelActiveNotification()
                    dismissAnimated()
                }

                override fun onRequestClose() {
                    dismissAnimated()
                }
            }
        )
        setContentView(holder.root)
        holder.bind(content)
        ReminderCardViewFactory.triggerSubtleHaptic(this)
        holder.playEnterAnimation()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        readIntentExtras(intent)
        holder.bind(content)
    }

    private fun configureLockscreenWindow() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    }

    private fun readIntentExtras(intent: Intent?) {
        if (intent == null) return
        content = ReminderPopupContent(
            notifId = intent.getIntExtra(ExactReminderReceiver.EXTRA_NOTIF_ID, -1),
            title = intent.getStringExtra(ExactReminderReceiver.EXTRA_TITLE)?.takeIf { it.isNotBlank() }
                ?: "事项提醒",
            body = intent.getStringExtra(ExactReminderReceiver.EXTRA_BODY)?.takeIf { it.isNotBlank() }
                ?: "设定的提醒时间已到",
            itemId = intent.getStringExtra(ExactReminderReceiver.EXTRA_ITEM_ID)?.takeIf { it.isNotBlank() }
        )
    }

    private fun cancelActiveNotification() {
        if (content.notifId > 0) {
            try {
                NotificationManagerCompat.from(this).cancel(content.notifId)
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun openTaskDetail() {
        cancelActiveNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
            if (km?.isKeyguardLocked == true) {
                km.requestDismissKeyguard(this, null)
            }
        }
        val launch = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (!content.itemId.isNullOrBlank()) {
                putExtra(ExactReminderReceiver.EXTRA_ITEM_ID, content.itemId)
            }
        }
        startActivity(launch)
        dismissAnimated()
    }

    private fun snoozeTenMinutes() {
        cancelActiveNotification()
        val snoozeAt = System.currentTimeMillis() + 10 * 60_000L
        val snoozeId = 940_000 + (System.currentTimeMillis() % 9_000).toInt()
        val cleanTitle = if (content.title.startsWith("稍后提醒")) content.title else "稍后提醒 · ${content.title}"
        ExactReminderReceiver.scheduleExactAlarm(
            applicationContext,
            snoozeId,
            snoozeAt,
            cleanTitle,
            content.body,
            content.itemId
        )
        Toast.makeText(applicationContext, "已设置 10 分钟后再次提醒", Toast.LENGTH_SHORT).show()
        dismissAnimated()
    }

    private fun dismissAnimated() {
        holder.playExitAnimation {
            finish()
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        dismissAnimated()
    }
}
