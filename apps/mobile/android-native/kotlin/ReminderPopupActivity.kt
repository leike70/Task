package com.shixiang.flow

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class ReminderPopupActivity : AppCompatActivity() {
    private var notifId: Int = -1
    private var reminderTitle: String = "事项提醒"
    private var reminderBody: String = "设定的提醒时间已到"
    private var itemId: String? = null
    private var dismissing = false

    private lateinit var scrimView: View
    private lateinit var sheetCard: LinearLayout
    private lateinit var titleView: TextView
    private lateinit var bodyView: TextView
    private lateinit var clockPillView: TextView
    private lateinit var primaryBtn: TextView

    private var dragStartRawY = 0f
    private var dragDeltaY = 0f

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureLockscreenWindow()
        readIntentExtras(intent)
        buildContentView()
        bindData()
        animateEnter()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        readIntentExtras(intent)
        bindData()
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
        notifId = intent.getIntExtra(ExactReminderReceiver.EXTRA_NOTIF_ID, -1)
        reminderTitle = intent.getStringExtra(ExactReminderReceiver.EXTRA_TITLE)?.takeIf { it.isNotBlank() }
            ?: "事项提醒"
        reminderBody = intent.getStringExtra(ExactReminderReceiver.EXTRA_BODY)?.takeIf { it.isNotBlank() }
            ?: "设定的提醒时间已到"
        itemId = intent.getStringExtra(ExactReminderReceiver.EXTRA_ITEM_ID)?.takeIf { it.isNotBlank() }
    }

    private fun dp(value: Float): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            resources.displayMetrics
        ).toInt()
    }

    private fun isNightMode(): Boolean {
        val uiMode = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        return uiMode == Configuration.UI_MODE_NIGHT_YES
    }

    private fun buildContentView() {
        val dark = isNightMode()
        val sheetBgColor = if (dark) Color.parseColor("#1D212A") else Color.parseColor("#FFFFFF")
        val sheetBorderColor = if (dark) Color.parseColor("#303645") else Color.parseColor("#E3E8F2")
        val textPrimary = if (dark) Color.parseColor("#EEF2F8") else Color.parseColor("#181C24")
        val textSecondary = if (dark) Color.parseColor("#AEB6C7") else Color.parseColor("#545F71")
        val handleColor = if (dark) Color.parseColor("#475063") else Color.parseColor("#CFD6E3")
        val accentBg = if (dark) Color.parseColor("#A8C7FA") else Color.parseColor("#0B57D0")
        val accentText = if (dark) Color.parseColor("#062E6F") else Color.parseColor("#FFFFFF")
        val badgeBg = if (dark) Color.parseColor("#223452") else Color.parseColor("#E8F0FE")
        val badgeText = if (dark) Color.parseColor("#A8C7FA") else Color.parseColor("#0B57D0")
        val tonalBg = if (dark) Color.parseColor("#2A303D") else Color.parseColor("#F1F4F9")
        val tonalText = if (dark) Color.parseColor("#D8DFEC") else Color.parseColor("#2B3445")
        val bodySurfaceBg = if (dark) Color.parseColor("#252A36") else Color.parseColor("#F6F8FC")

        val root = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.TRANSPARENT)
        }

        scrimView = View(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#7A080C16"))
            alpha = 0f
            setOnClickListener { dismissAnimated() }
        }
        root.addView(scrimView)

        val cardBg = GradientDrawable().apply {
            setColor(sheetBgColor)
            val r = dp(28f).toFloat()
            cornerRadii = floatArrayOf(r, r, r, r, r, r, r, r)
            setStroke(dp(1f), sheetBorderColor)
        }

        sheetCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg
            elevation = dp(18f).toFloat()
            setPadding(dp(22f), dp(12f), dp(22f), dp(20f))
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            ).apply {
                leftMargin = dp(12f)
                rightMargin = dp(12f)
                bottomMargin = dp(14f)
            }
        }

        // Handle bar (drag down to dismiss)
        val handleWrap = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(22f)
            )
        }
        val handleBar = View(this).apply {
            background = GradientDrawable().apply {
                setColor(handleColor)
                cornerRadius = dp(99f).toFloat()
            }
            layoutParams = FrameLayout.LayoutParams(dp(40f), dp(4f), Gravity.CENTER)
        }
        handleWrap.addView(handleBar)
        sheetCard.addView(handleWrap)

        // Attach swipe-down gesture on card
        sheetCard.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    dragStartRawY = event.rawY
                    dragDeltaY = 0f
                    false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dy = event.rawY - dragStartRawY
                    if (dy > 0f) {
                        dragDeltaY = dy
                        v.translationY = dy
                        scrimView.alpha = (1f - dy / dp(260f)).coerceIn(0.15f, 1f)
                        true
                    } else {
                        false
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (dragDeltaY > dp(84f)) {
                        dismissAnimated()
                        true
                    } else if (dragDeltaY > 0f) {
                        v.animate().translationY(0f).setDuration(180L).start()
                        scrimView.animate().alpha(1f).setDuration(180L).start()
                        dragDeltaY = 0f
                        true
                    } else {
                        false
                    }
                }
                else -> false
            }
        }

        // Top meta row: Bell icon badge + "Task 提醒" + current clock pill
        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(4f)
            }
        }

        val iconBox = FrameLayout(this).apply {
            background = GradientDrawable().apply {
                setColor(badgeBg)
                cornerRadius = dp(12f).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(dp(36f), dp(36f))
        }
        val bellIcon = ImageView(this).apply {
            setImageResource(R.drawable.ic_stat_shixiang)
            setColorFilter(badgeText)
            layoutParams = FrameLayout.LayoutParams(dp(20f), dp(20f), Gravity.CENTER)
        }
        iconBox.addView(bellIcon)
        headerRow.addView(iconBox)

        val appLabel = TextView(this).apply {
            text = "Task 到期提醒"
            setTextColor(badgeText)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f
            ).apply {
                leftMargin = dp(10f)
            }
        }
        headerRow.addView(appLabel)

        clockPillView = TextView(this).apply {
            setTextColor(textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            background = GradientDrawable().apply {
                setColor(tonalBg)
                cornerRadius = dp(99f).toFloat()
            }
            setPadding(dp(10f), dp(4f), dp(10f), dp(4f))
        }
        headerRow.addView(clockPillView)
        sheetCard.addView(headerRow)

        // Title
        titleView = TextView(this).apply {
            setTextColor(textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(14f)
            }
        }
        sheetCard.addView(titleView)

        // Body surface
        bodyView = TextView(this).apply {
            setTextColor(textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            setLineSpacing(dp(3f).toFloat(), 1.0f)
            maxLines = 5
            ellipsize = TextUtils.TruncateAt.END
            background = GradientDrawable().apply {
                setColor(bodySurfaceBg)
                cornerRadius = dp(16f).toFloat()
            }
            setPadding(dp(14f), dp(12f), dp(14f), dp(12f))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10f)
            }
        }
        sheetCard.addView(bodyView)

        // Primary CTA button ("查看详情" / "打开 Task")
        primaryBtn = TextView(this).apply {
            gravity = Gravity.CENTER
            setTextColor(accentText)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            background = GradientDrawable().apply {
                setColor(accentBg)
                cornerRadius = dp(99f).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(48f)
            ).apply {
                topMargin = dp(16f)
            }
            setOnClickListener { openTaskDetail() }
        }
        sheetCard.addView(primaryBtn)

        // Secondary row: "10 分钟后" + "知道了"
        val secondaryRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10f)
            }
        }

        val snoozeBtn = TextView(this).apply {
            text = "10 分钟后再提醒"
            gravity = Gravity.CENTER
            setTextColor(tonalText)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            background = GradientDrawable().apply {
                setColor(tonalBg)
                cornerRadius = dp(99f).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, dp(44f), 1.25f).apply {
                rightMargin = dp(8f)
            }
            setOnClickListener { snoozeTenMinutes() }
        }

        val dismissBtn = TextView(this).apply {
            text = "知道了"
            gravity = Gravity.CENTER
            setTextColor(textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            background = GradientDrawable().apply {
                setColor(Color.TRANSPARENT)
                setStroke(dp(1f), sheetBorderColor)
                cornerRadius = dp(99f).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, dp(44f), 1f)
            setOnClickListener {
                cancelActiveNotification()
                dismissAnimated()
            }
        }

        secondaryRow.addView(snoozeBtn)
        secondaryRow.addView(dismissBtn)
        sheetCard.addView(secondaryRow)

        root.addView(sheetCard)

        // Respect system gesture / navigation bar insets at bottom
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            val lp = sheetCard.layoutParams as FrameLayout.LayoutParams
            lp.bottomMargin = dp(14f) + navBottom
            sheetCard.layoutParams = lp
            insets
        }

        setContentView(root)
    }

    private fun bindData() {
        titleView.text = reminderTitle
        bodyView.text = reminderBody
        clockPillView.text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
        primaryBtn.text = if (!itemId.isNullOrBlank()) "查看事项详情" else "打开 Task"
    }

    private fun animateEnter() {
        sheetCard.translationY = dp(420f).toFloat()
        sheetCard.post {
            val startY = (sheetCard.height + dp(48f)).toFloat().coerceAtLeast(dp(320f).toFloat())
            sheetCard.translationY = startY
            val slideUp = ObjectAnimator.ofFloat(sheetCard, View.TRANSLATION_Y, startY, 0f).apply {
                duration = 280L
                interpolator = DecelerateInterpolator(2.2f)
            }
            val fadeIn = ObjectAnimator.ofFloat(scrimView, View.ALPHA, 0f, 1f).apply {
                duration = 220L
            }
            AnimatorSet().apply {
                playTogether(slideUp, fadeIn)
                start()
            }
        }
    }

    private fun cancelActiveNotification() {
        if (notifId > 0) {
            try {
                NotificationManagerCompat.from(this).cancel(notifId)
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
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (!itemId.isNullOrBlank()) {
                putExtra(ExactReminderReceiver.EXTRA_ITEM_ID, itemId)
            }
        }
        startActivity(launch)
        dismissAnimated()
    }

    private fun snoozeTenMinutes() {
        cancelActiveNotification()
        val snoozeAt = System.currentTimeMillis() + 10 * 60_000L
        val snoozeId = 940_000 + (System.currentTimeMillis() % 9_000).toInt()
        val cleanTitle = if (reminderTitle.startsWith("稍后提醒")) reminderTitle else "稍后提醒 · $reminderTitle"
        ExactReminderReceiver.scheduleExactAlarm(
            applicationContext,
            snoozeId,
            snoozeAt,
            cleanTitle,
            reminderBody,
            itemId
        )
        Toast.makeText(applicationContext, "已设置 10 分钟后再次提醒", Toast.LENGTH_SHORT).show()
        dismissAnimated()
    }

    private fun dismissAnimated() {
        if (dismissing) return
        dismissing = true
        val targetY = (sheetCard.height + dp(60f)).toFloat().coerceAtLeast(dp(320f).toFloat())
        val slideDown = ObjectAnimator.ofFloat(sheetCard, View.TRANSLATION_Y, sheetCard.translationY, targetY).apply {
            duration = 200L
            interpolator = DecelerateInterpolator(1.6f)
        }
        val fadeOut = ObjectAnimator.ofFloat(scrimView, View.ALPHA, scrimView.alpha, 0f).apply {
            duration = 180L
        }
        AnimatorSet().apply {
            playTogether(slideDown, fadeOut)
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    finish()
                    @Suppress("DEPRECATION")
                    overridePendingTransition(0, 0)
                }
            })
            start()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        dismissAnimated()
    }
}
