package com.shixiang.flow

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class ReminderPopupContent(
    val notifId: Int,
    val title: String,
    val body: String,
    val itemId: String?
)

interface ReminderPopupCallbacks {
    fun onPrimaryAction()
    fun onSnoozeTenMinutes()
    fun onDismissConfirmed()
    fun onRequestClose()
}

class ReminderSheetHolder(
    val root: FrameLayout,
    private val scrimView: View,
    private val sheetCard: LinearLayout,
    private val kickerView: TextView,
    private val titleView: TextView,
    private val bodyContainer: LinearLayout,
    private val clockPillView: TextView,
    private val primaryBtn: TextView,
    private val dark: Boolean,
    private val dpFn: (Float) -> Int
) {
    private var dismissing = false

    fun bind(content: ReminderPopupContent) {
        val parsed = parseDisplayParts(content.title, content.body)
        kickerView.text = parsed.kicker
        titleView.text = parsed.headline
        clockPillView.text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
        primaryBtn.text = if (!content.itemId.isNullOrBlank()) "查看事项详情" else "打开 Task"

        bodyContainer.removeAllViews()
        val textPrimary = if (dark) Color.parseColor("#E8EEF8") else Color.parseColor("#1E293B")
        val textMuted = if (dark) Color.parseColor("#9BA6BA") else Color.parseColor("#526074")
        val chipBg = if (dark) Color.parseColor("#273349") else Color.parseColor("#E8F0FE")
        val chipText = if (dark) Color.parseColor("#A8C7FA") else Color.parseColor("#0B57D0")
        val neutralChipBg = if (dark) Color.parseColor("#252C3B") else Color.parseColor("#EAF0F8")
        val neutralChipText = if (dark) Color.parseColor("#C7D0E0") else Color.parseColor("#3B4759")

        if (parsed.detailLine.isNotBlank()) {
            val detailTv = TextView(bodyContainer.context).apply {
                text = parsed.detailLine
                setTextColor(textPrimary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
                setLineSpacing(dpFn(3f).toFloat(), 1.0f)
                maxLines = 4
                ellipsize = TextUtils.TruncateAt.END
            }
            bodyContainer.addView(detailTv)
        }

        if (parsed.metaTags.isNotEmpty()) {
            val tagCol = LinearLayout(bodyContainer.context).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply {
                    if (parsed.detailLine.isNotBlank()) topMargin = dpFn(9f)
                }
            }
            for ((index, tag) in parsed.metaTags.take(3).withIndex()) {
                val isHighlight = index == 0
                val pill = TextView(bodyContainer.context).apply {
                    text = tag
                    setTextColor(if (isHighlight) chipText else neutralChipText)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
                    setLineSpacing(dpFn(2f).toFloat(), 1.0f)
                    maxLines = 2
                    ellipsize = TextUtils.TruncateAt.END
                    background = GradientDrawable().apply {
                        setColor(if (isHighlight) chipBg else neutralChipBg)
                        cornerRadius = dpFn(10f).toFloat()
                    }
                    setPadding(dpFn(10f), dpFn(6f), dpFn(10f), dpFn(6f))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply {
                        if (index > 0) topMargin = dpFn(6f)
                    }
                }
                tagCol.addView(pill)
            }
            bodyContainer.addView(tagCol)
        }

        if (bodyContainer.childCount == 0) {
            val fallback = TextView(bodyContainer.context).apply {
                text = content.body.ifBlank { "设定的提醒时间已到" }
                setTextColor(textMuted)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            }
            bodyContainer.addView(fallback)
        }
    }

    fun playEnterAnimation() {
        dismissing = false
        sheetCard.alpha = 0f
        sheetCard.translationY = dpFn(360f).toFloat()
        sheetCard.post {
            val startY = (sheetCard.height + dpFn(56f)).toFloat().coerceAtLeast(dpFn(300f).toFloat())
            sheetCard.translationY = startY
            val slideUp = ObjectAnimator.ofFloat(sheetCard, View.TRANSLATION_Y, startY, 0f).apply {
                duration = 340L
                interpolator = OvershootInterpolator(0.45f)
            }
            val cardFade = ObjectAnimator.ofFloat(sheetCard, View.ALPHA, 0f, 1f).apply {
                duration = 180L
            }
            val scrimFade = ObjectAnimator.ofFloat(scrimView, View.ALPHA, 0f, 1f).apply {
                duration = 240L
            }
            AnimatorSet().apply {
                playTogether(slideUp, cardFade, scrimFade)
                start()
            }
        }
    }

    fun playExitAnimation(onEnd: () -> Unit) {
        if (dismissing) return
        dismissing = true
        val targetY = (sheetCard.height + dpFn(64f)).toFloat().coerceAtLeast(dpFn(320f).toFloat())
        val slideDown = ObjectAnimator.ofFloat(sheetCard, View.TRANSLATION_Y, sheetCard.translationY, targetY).apply {
            duration = 210L
            interpolator = DecelerateInterpolator(1.7f)
        }
        val cardFade = ObjectAnimator.ofFloat(sheetCard, View.ALPHA, sheetCard.alpha, 0.25f).apply {
            duration = 180L
        }
        val scrimFade = ObjectAnimator.ofFloat(scrimView, View.ALPHA, scrimView.alpha, 0f).apply {
            duration = 190L
        }
        AnimatorSet().apply {
            playTogether(slideDown, cardFade, scrimFade)
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    onEnd()
                }
            })
            start()
        }
    }

    private data class ParsedDisplay(
        val kicker: String,
        val headline: String,
        val detailLine: String,
        val metaTags: List<String>
    )

    private fun parseDisplayParts(rawTitle: String, rawBody: String): ParsedDisplay {
        val cleanTitle = rawTitle.trim().ifBlank { "Task 到期提醒" }
        val cleanBody = rawBody.trim()
        val segments = cleanBody.split(" · ").map { it.trim() }.filter { it.isNotEmpty() }

        // Real scheduled reminder bodies look like: "高等数学期末考试 · 地点：教三201 · 明天 09:00"
        val isStructuredItem = segments.size >= 2 &&
            (cleanTitle.contains("提醒") || cleanTitle.contains("开始") || cleanTitle.contains("截止"))
        if (isStructuredItem) {
            val headline = segments.first()
            val tags = segments.drop(1)
            return ParsedDisplay(
                kicker = cleanTitle,
                headline = headline,
                detailLine = "",
                metaTags = tags
            )
        }

        return ParsedDisplay(
            kicker = "Task 到期提醒",
            headline = cleanTitle,
            detailLine = cleanBody,
            metaTags = emptyList()
        )
    }
}

object ReminderCardViewFactory {
    fun resolveUseDarkTheme(context: Context): Boolean {
        val savedMode = ExactReminderReceiver.getAppThemeMode(context)
        return when (savedMode) {
            "light" -> false
            "dark" -> true
            else -> {
                val uiMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
                uiMode == Configuration.UI_MODE_NIGHT_YES
            }
        }
    }

    fun triggerSubtleHaptic(context: Context) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator?.vibrate(
                    VibrationEffect.createOneShot(24L, VibrationEffect.DEFAULT_AMPLITUDE)
                )
            } else {
                @Suppress("DEPRECATION")
                val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator?.vibrate(
                        VibrationEffect.createOneShot(24L, VibrationEffect.DEFAULT_AMPLITUDE)
                    )
                } else {
                    @Suppress("DEPRECATION")
                    vibrator?.vibrate(24L)
                }
            }
        } catch (_: Exception) {
            // ignore vibration failures
        }
    }

    fun create(
        context: Context,
        callbacks: ReminderPopupCallbacks,
        handleBackKey: Boolean = false
    ): ReminderSheetHolder {
        val dark = resolveUseDarkTheme(context)
        val palette = ExactReminderReceiver.getAppPalette(context)
        val dp = { value: Float ->
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                context.resources.displayMetrics
            ).toInt()
        }

        // Palette-aware color-clash tokens synchronized with the web app
        val accentTextHex: String
        val primaryStartHex: String
        val primaryEndHex: String
        val primaryFgHex: String
        val snoozeBgHex: String
        val snoozeFgHex: String
        val iconStartHex: String
        val iconEndHex: String
        val cardTopHex: String
        val clockBgHex: String

        when (palette) {
            "klein_orange" -> {
                cardTopHex = if (dark) "#1A223D" else "#F2F5FF"
                iconStartHex = if (dark) "#23356E" else "#DCE6FF"
                iconEndHex = if (dark) "#1A2754" else "#C6D8FF"
                accentTextHex = if (dark) "#8CB0FF" else "#194BFF"
                clockBgHex = if (dark) "#3B241A" else "#FFE7DC"
                primaryStartHex = if (dark) "#8CB0FF" else "#194BFF"
                primaryEndHex = if (dark) "#6C95FF" else "#0F38CC"
                primaryFgHex = if (dark) "#07174A" else "#FFFFFF"
                snoozeBgHex = if (dark) "#3A2319" else "#FFE5DA"
                snoozeFgHex = if (dark) "#FF9A70" else "#C83E0A"
            }
            "mint_magenta" -> {
                cardTopHex = if (dark) "#142623" else "#EFFBF7"
                iconStartHex = if (dark) "#183F37" else "#D2F5E9"
                iconEndHex = if (dark) "#12302A" else "#B8EDD9"
                accentTextHex = if (dark) "#52E5B7" else "#008764"
                clockBgHex = if (dark) "#3D1B2C" else "#FCE0EC"
                primaryStartHex = if (dark) "#52E5B7" else "#009872"
                primaryEndHex = if (dark) "#2ECFA0" else "#00785A"
                primaryFgHex = if (dark) "#04291E" else "#FFFFFF"
                snoozeBgHex = if (dark) "#3D1B2C" else "#FCE0EC"
                snoozeFgHex = if (dark) "#FF7EB4" else "#BE185D"
            }
            "matcha_amber" -> {
                cardTopHex = if (dark) "#19241D" else "#F6F7F0"
                iconStartHex = if (dark) "#213B2B" else "#DCEFE3"
                iconEndHex = if (dark) "#192E21" else "#C6E5D1"
                accentTextHex = if (dark) "#75D8A5" else "#1F6B48"
                clockBgHex = if (dark) "#3B2D15" else "#FDECC8"
                primaryStartHex = if (dark) "#75D8A5" else "#237850"
                primaryEndHex = if (dark) "#55C48C" else "#185A3B"
                primaryFgHex = if (dark) "#082918" else "#FFFFFF"
                snoozeBgHex = if (dark) "#3B2D15" else "#FDECC8"
                snoozeFgHex = if (dark) "#FBBF24" else "#B45309"
            }
            "violet_lime" -> {
                cardTopHex = if (dark) "#211A34" else "#F5F2FF"
                iconStartHex = if (dark) "#322559" else "#E9DEFF"
                iconEndHex = if (dark) "#261B45" else "#DAC8FF"
                accentTextHex = if (dark) "#C7A8FF" else "#6D28D9"
                clockBgHex = if (dark) "#2A3615" else "#EBFCCB"
                primaryStartHex = if (dark) "#C7A8FF" else "#7C3AED"
                primaryEndHex = if (dark) "#A882FA" else "#5B21B6"
                primaryFgHex = if (dark) "#210B47" else "#FFFFFF"
                snoozeBgHex = if (dark) "#2A3615" else "#EBFCCB"
                snoozeFgHex = if (dark) "#BEF264" else "#3F6212"
            }
            "crimson_gold" -> {
                cardTopHex = if (dark) "#2B181D" else "#FDF4F5"
                iconStartHex = if (dark) "#47212B" else "#FDE0E5"
                iconEndHex = if (dark) "#361820" else "#FAC8D1"
                accentTextHex = if (dark) "#FF8599" else "#C41E3A"
                clockBgHex = if (dark) "#3A2B16" else "#FEF0D1"
                primaryStartHex = if (dark) "#FF8599" else "#D92646"
                primaryEndHex = if (dark) "#F5657E" else "#A6162F"
                primaryFgHex = if (dark) "#3D0711" else "#FFFFFF"
                snoozeBgHex = if (dark) "#3A2B16" else "#FEF0D1"
                snoozeFgHex = if (dark) "#F5C469" else "#A15106"
            }
            else -> {
                cardTopHex = if (dark) "#21293B" else "#F5F9FF"
                iconStartHex = if (dark) "#243A61" else "#E8F0FE"
                iconEndHex = if (dark) "#1A2B48" else "#D2E3FC"
                accentTextHex = if (dark) "#9CC2FF" else "#0B57D0"
                clockBgHex = if (dark) "#242D3F" else "#EEF3FB"
                primaryStartHex = if (dark) "#B1CEFF" else "#1A73E8"
                primaryEndHex = if (dark) "#8AB4F8" else "#0B57D0"
                primaryFgHex = if (dark) "#052861" else "#FFFFFF"
                snoozeBgHex = if (dark) "#23324D" else "#E8F0FE"
                snoozeFgHex = if (dark) "#A8C7FA" else "#0B57D0"
            }
        }

        val scrimColor = if (dark) Color.parseColor("#8C04070E") else Color.parseColor("#540B172A")
        val cardTopColor = Color.parseColor(cardTopHex)
        val cardBottomColor = if (dark) Color.parseColor("#161A23") else Color.parseColor("#FFFFFF")
        val cardStrokeColor = if (dark) Color.parseColor("#2F394F") else Color.parseColor("#DCE5F4")
        val textPrimary = if (dark) Color.parseColor("#F2F6FC") else Color.parseColor("#111827")
        val textSecondary = if (dark) Color.parseColor("#9DA8BC") else Color.parseColor("#5A667A")
        val handleColor = if (dark) Color.parseColor("#47536B") else Color.parseColor("#CBD5E1")
        val iconStart = Color.parseColor(iconStartHex)
        val iconEnd = Color.parseColor(iconEndHex)
        val accentText = Color.parseColor(accentTextHex)
        val clockBg = Color.parseColor(clockBgHex)
        val closeBg = if (dark) Color.parseColor("#252C3B") else Color.parseColor("#F1F5F9")
        val closeFg = if (dark) Color.parseColor("#A6B1C4") else Color.parseColor("#64748B")
        val infoPanelBg = if (dark) Color.parseColor("#1D2330") else Color.parseColor("#F4F7FC")
        val infoPanelBorder = if (dark) Color.parseColor("#2B3448") else Color.parseColor("#E5ECF7")
        val primaryStart = Color.parseColor(primaryStartHex)
        val primaryEnd = Color.parseColor(primaryEndHex)
        val primaryFg = Color.parseColor(primaryFgHex)
        val snoozeBg = Color.parseColor(snoozeBgHex)
        val snoozeFg = Color.parseColor(snoozeFgHex)
        val dismissBg = if (dark) Color.parseColor("#232836") else Color.parseColor("#F1F5F9")
        val dismissFg = if (dark) Color.parseColor("#C1CADB") else Color.parseColor("#475569")

        val root = object : FrameLayout(context) {
            override fun dispatchKeyEvent(event: KeyEvent): Boolean {
                if (handleBackKey && event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                    callbacks.onRequestClose()
                    return true
                }
                return super.dispatchKeyEvent(event)
            }
        }.apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.TRANSPARENT)
            isFocusableInTouchMode = handleBackKey
        }

        val scrimView = View(context).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(scrimColor)
            alpha = 0f
            setOnClickListener { callbacks.onRequestClose() }
        }
        root.addView(scrimView)

        val cardBg = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(cardTopColor, cardBottomColor, cardBottomColor)
        ).apply {
            cornerRadius = dp(30f).toFloat()
            setStroke(dp(1f), cardStrokeColor)
        }

        val sheetCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg
            elevation = dp(24f).toFloat()
            setPadding(dp(22f), dp(10f), dp(22f), dp(22f))
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            ).apply {
                leftMargin = dp(12f)
                rightMargin = dp(12f)
                bottomMargin = dp(16f)
            }
        }

        // Top drag pill
        val handleWrap = FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(20f)
            )
        }
        val handleBar = View(context).apply {
            background = GradientDrawable().apply {
                setColor(handleColor)
                cornerRadius = dp(99f).toFloat()
            }
            layoutParams = FrameLayout.LayoutParams(dp(42f), dp(4f), Gravity.CENTER)
        }
        handleWrap.addView(handleBar)
        sheetCard.addView(handleWrap)

        // Smooth swipe-down-to-dismiss
        var dragStartRawY = 0f
        var dragDeltaY = 0f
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
                        scrimView.alpha = (1f - dy / dp(280f)).coerceIn(0.12f, 1f)
                        true
                    } else {
                        false
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (dragDeltaY > dp(82f)) {
                        callbacks.onRequestClose()
                        true
                    } else if (dragDeltaY > 0f) {
                        v.animate().translationY(0f).setDuration(200L).setInterpolator(OvershootInterpolator(0.5f)).start()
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

        // Header row: Bell badge + Kicker + Clock Pill + Subtle Close X
        val headerRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(6f)
            }
        }

        val iconBox = FrameLayout(context).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(iconStart, iconEnd)
            ).apply {
                cornerRadius = dp(14f).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(dp(40f), dp(40f))
        }
        val bellIcon = ImageView(context).apply {
            setImageResource(R.drawable.ic_stat_shixiang)
            setColorFilter(accentText)
            layoutParams = FrameLayout.LayoutParams(dp(21f), dp(21f), Gravity.CENTER)
        }
        iconBox.addView(bellIcon)
        headerRow.addView(iconBox)

        val kickerCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                leftMargin = dp(12f)
                rightMargin = dp(8f)
            }
        }
        val kickerView = TextView(context).apply {
            text = "Task 到期提醒"
            setTextColor(accentText)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        val subBrandView = TextView(context).apply {
            text = "按系统时钟准点送达"
            setTextColor(textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(1f)
            }
        }
        kickerCol.addView(kickerView)
        kickerCol.addView(subBrandView)
        headerRow.addView(kickerCol)

        val clockPillView = TextView(context).apply {
            setTextColor(accentText)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            background = GradientDrawable().apply {
                setColor(clockBg)
                cornerRadius = dp(99f).toFloat()
            }
            setPadding(dp(11f), dp(5f), dp(11f), dp(5f))
        }
        headerRow.addView(clockPillView)

        val closeBtn = TextView(context).apply {
            text = "✕"
            gravity = Gravity.CENTER
            setTextColor(closeFg)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            background = GradientDrawable().apply {
                setColor(closeBg)
                shape = GradientDrawable.OVAL
            }
            layoutParams = LinearLayout.LayoutParams(dp(30f), dp(30f)).apply {
                leftMargin = dp(8f)
            }
            setOnClickListener { callbacks.onRequestClose() }
        }
        headerRow.addView(closeBtn)
        sheetCard.addView(headerRow)

        // Headline
        val titleView = TextView(context).apply {
            setTextColor(textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 21f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            setLineSpacing(dp(2f).toFloat(), 1.0f)
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(16f)
            }
        }
        sheetCard.addView(titleView)

        // Structured details surface
        val bodyContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(infoPanelBg)
                cornerRadius = dp(18f).toFloat()
                setStroke(dp(1f), infoPanelBorder)
            }
            setPadding(dp(15f), dp(13f), dp(15f), dp(13f))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12f)
            }
        }
        sheetCard.addView(bodyContainer)

        // Helper for tactile press scaling on pill buttons
        fun attachPressScale(view: View) {
            view.setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> v.animate().scaleX(0.97f).scaleY(0.97f).setDuration(90L).start()
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> v.animate().scaleX(1f).scaleY(1f).setDuration(120L).start()
                }
                false
            }
        }

        // Primary CTA pill
        val primaryBtn = TextView(context).apply {
            gravity = Gravity.CENTER
            setTextColor(primaryFg)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            minHeight = dp(50f)
            setPadding(dp(18f), dp(12f), dp(18f), dp(12f))
            background = GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                intArrayOf(primaryStart, primaryEnd)
            ).apply {
                cornerRadius = dp(99f).toFloat()
            }
            elevation = dp(4f).toFloat()
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(18f)
            }
            setOnClickListener { callbacks.onPrimaryAction() }
        }
        attachPressScale(primaryBtn)
        sheetCard.addView(primaryBtn)

        // Secondary action row
        val secondaryRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10f)
            }
        }

        val snoozeBtn = TextView(context).apply {
            text = "10 分钟后再提醒"
            gravity = Gravity.CENTER
            setTextColor(snoozeFg)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            minHeight = dp(45f)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(12f), dp(10f), dp(12f), dp(10f))
            background = GradientDrawable().apply {
                setColor(snoozeBg)
                cornerRadius = dp(99f).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.35f).apply {
                rightMargin = dp(8f)
            }
            setOnClickListener { callbacks.onSnoozeTenMinutes() }
        }
        attachPressScale(snoozeBtn)

        val dismissBtn = TextView(context).apply {
            text = "知道了"
            gravity = Gravity.CENTER
            setTextColor(dismissFg)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            minHeight = dp(45f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(12f), dp(10f), dp(12f), dp(10f))
            background = GradientDrawable().apply {
                setColor(dismissBg)
                cornerRadius = dp(99f).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { callbacks.onDismissConfirmed() }
        }
        attachPressScale(dismissBtn)

        secondaryRow.addView(snoozeBtn)
        secondaryRow.addView(dismissBtn)
        sheetCard.addView(secondaryRow)

        root.addView(sheetCard)

        // Respect navigation bar inset
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            val lp = sheetCard.layoutParams as FrameLayout.LayoutParams
            lp.bottomMargin = dp(16f) + navBottom
            sheetCard.layoutParams = lp
            insets
        }

        return ReminderSheetHolder(
            root = root,
            scrimView = scrimView,
            sheetCard = sheetCard,
            kickerView = kickerView,
            titleView = titleView,
            bodyContainer = bodyContainer,
            clockPillView = clockPillView,
            primaryBtn = primaryBtn,
            dark = dark,
            dpFn = dp
        )
    }
}
