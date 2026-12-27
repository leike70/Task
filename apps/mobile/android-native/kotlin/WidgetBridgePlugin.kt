package com.shixiang.flow

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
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

    @PluginMethod
    fun getAppVersion(call: PluginCall) {
        val ctx = context
        try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                ctx.packageManager.getPackageInfo(ctx.packageName, 0)
            }
            val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                info.versionCode.toLong()
            }
            val res = JSObject()
            res.put("versionName", info.versionName ?: "1.0.0")
            res.put("versionCode", versionCode)
            call.resolve(res)
        } catch (err: Exception) {
            call.reject("读取版本号失败：${err.message ?: "未知错误"}")
        }
    }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim()
        if (rawUrl.isNullOrBlank()) {
            call.reject("无效链接")
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve()
        } catch (err: Exception) {
            call.reject("无法打开链接：${err.message ?: "未知错误"}")
        }
    }

    @PluginMethod
    fun openInstallPermissionSettings(call: PluginCall) {
        val ctx = context
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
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
    fun downloadAndInstallApk(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim()
        val versionName = call.getString("versionName")?.trim() ?: "latest"
        if (rawUrl.isNullOrBlank()) {
            call.reject("缺少 APK 下载地址")
            return
        }

        val appCtx = context.applicationContext
        Thread {
            var partFile: File? = null
            try {
                val updatesDir = File(appCtx.cacheDir, "updates").apply { mkdirs() }
                // Clean older downloaded APKs to avoid wasting storage
                updatesDir.listFiles()?.forEach { old ->
                    if (old.isFile && (old.name.endsWith(".apk") || old.name.endsWith(".part"))) {
                        old.delete()
                    }
                }
                val safeVer = versionName.replace(Regex("[^0-9A-Za-z._-]"), "_")
                val targetFile = File(updatesDir, "Task-$safeVer.apk")
                partFile = File(updatesDir, "Task-$safeVer.apk.part")

                val conn = openFollowingRedirects(rawUrl)
                try {
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        throw IllegalStateException("下载失败（HTTP $code）")
                    }
                    val totalBytes = conn.contentLengthLong
                    var downloadedBytes = 0L
                    var lastEmitMs = 0L

                    conn.inputStream.use { input ->
                        FileOutputStream(partFile).use { output ->
                            val buffer = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buffer)
                                if (read <= 0) break
                                output.write(buffer, 0, read)
                                downloadedBytes += read

                                val now = System.currentTimeMillis()
                                if (now - lastEmitMs >= 160L) {
                                    lastEmitMs = now
                                    val percent = if (totalBytes > 0L) {
                                        ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                    } else {
                                        -1
                                    }
                                    val evt = JSObject()
                                    evt.put("percent", percent)
                                    evt.put("downloadedBytes", downloadedBytes)
                                    evt.put("totalBytes", totalBytes)
                                    notifyListeners("apkDownloadProgress", evt)
                                }
                            }
                            output.flush()
                        }
                    }

                    if (downloadedBytes < 200_000L || !isValidApkArchive(partFile)) {
                        partFile.delete()
                        throw IllegalStateException("下载内容不是有效的 APK 安装包，请尝试切换下载源或用浏览器下载")
                    }

                    if (targetFile.exists()) targetFile.delete()
                    if (!partFile.renameTo(targetFile)) {
                        partFile.copyTo(targetFile, overwrite = true)
                        partFile.delete()
                    }

                    val doneEvt = JSObject()
                    doneEvt.put("percent", 100)
                    doneEvt.put("downloadedBytes", targetFile.length())
                    doneEvt.put("totalBytes", targetFile.length())
                    notifyListeners("apkDownloadProgress", doneEvt)

                    val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        appCtx.packageManager.canRequestPackageInstalls()
                    } else {
                        true
                    }

                    if (canInstall) {
                        launchApkInstaller(targetFile)
                    }

                    val res = JSObject()
                    res.put("ok", true)
                    res.put("needsPermission", !canInstall)
                    res.put("filePath", targetFile.absolutePath)
                    call.resolve(res)
                } finally {
                    conn.disconnect()
                }
            } catch (err: Exception) {
                partFile?.delete()
                call.reject(err.message ?: "下载安装包失败")
            }
        }.start()
    }

    @PluginMethod
    fun installDownloadedApk(call: PluginCall) {
        val filePath = call.getString("filePath")?.trim()
        if (filePath.isNullOrBlank()) {
            call.reject("找不到已下载的安装包路径")
            return
        }
        val apkFile = File(filePath)
        if (!apkFile.exists() || !isValidApkArchive(apkFile)) {
            call.reject("本地安装包不存在或已失效，请重新下载")
            return
        }
        val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
        if (!canInstall) {
            val res = JSObject()
            res.put("ok", false)
            res.put("needsPermission", true)
            call.resolve(res)
            return
        }
        try {
            launchApkInstaller(apkFile)
            val res = JSObject()
            res.put("ok", true)
            res.put("needsPermission", false)
            call.resolve(res)
        } catch (err: Exception) {
            call.reject("无法拉起系统安装器：${err.message ?: "未知错误"}")
        }
    }

    private fun openFollowingRedirects(initialUrl: String): HttpURLConnection {
        var currentUrl = initialUrl
        var redirects = 0
        while (redirects < 8) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                requestMethod = "GET"
                setRequestProperty("User-Agent", "Task-Android-Updater/1.5")
                setRequestProperty("Accept", "application/octet-stream, */*")
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) {
                    throw IllegalStateException("下载地址重定向无效")
                }
                currentUrl = URL(URL(currentUrl), loc).toString()
                redirects++
                continue
            }
            return conn
        }
        throw IllegalStateException("下载地址重定向次数过多")
    }

    private fun isValidApkArchive(file: File): Boolean {
        if (!file.exists() || file.length() < 4L) return false
        return try {
            FileInputStream(file).use { fis ->
                val sig = ByteArray(2)
                val read = fis.read(sig)
                read == 2 && sig[0] == 0x50.toByte() && sig[1] == 0x4B.toByte()
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun launchApkInstaller(apkFile: File) {
        val ctx = context
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", apkFile)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        ctx.startActivity(intent)
    }
}
