import fs from 'node:fs';
import path from 'node:path';

const mobileRoot = path.resolve(import.meta.dirname, '..');
const androidDir = path.join(mobileRoot, 'android');
const srcMain = path.join(androidDir, 'app', 'src', 'main');
const pkgDir = path.join(srcMain, 'java', 'com', 'shixiang', 'flow');
const nativeSrc = path.join(mobileRoot, 'android-native');

if (!fs.existsSync(srcMain)) {
  console.error('android/ 工程尚未生成，请先运行 npx cap add android');
  process.exit(1);
}

// 1. Copy Kotlin sources & remove Java template / removed widget provider if present
fs.mkdirSync(pkgDir, { recursive: true });
for (const oldFile of ['MainActivity.java', 'UrgentItemsWidgetProvider.kt']) {
  const p = path.join(pkgDir, oldFile);
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

for (const file of fs.readdirSync(path.join(nativeSrc, 'kotlin'))) {
  fs.copyFileSync(path.join(nativeSrc, 'kotlin', file), path.join(pkgDir, file));
}

// 2. Copy native XML/PNG resources & clean stale placeholder/widget resources
const staleAssets = [
  path.join(srcMain, 'res', 'drawable-v24', 'ic_launcher_foreground.xml'),
  path.join(srcMain, 'res', 'drawable', 'ic_launcher_background.xml'),
  path.join(srcMain, 'res', 'layout', 'widget_urgent_items.xml'),
  path.join(srcMain, 'res', 'xml', 'widget_urgent_items_info.xml'),
  path.join(srcMain, 'res', 'values', 'widget_colors.xml'),
  path.join(srcMain, 'res', 'values-night', 'widget_colors.xml'),
  path.join(srcMain, 'res', 'drawable', 'widget_bg.xml'),
  path.join(srcMain, 'res', 'drawable', 'widget_check_checked.xml'),
  path.join(srcMain, 'res', 'drawable', 'widget_check_unchecked.xml'),
  path.join(srcMain, 'res', 'drawable', 'widget_event_bar.xml'),
  path.join(srcMain, 'res', 'drawable', 'widget_pill_bg.xml'),
  path.join(srcMain, 'res', 'drawable', 'widget_section_bg.xml'),
  ...['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'].map((dpi) =>
    path.join(srcMain, 'res', `mipmap-${dpi}`, 'ic_launcher_foreground.png')
  ),
];
for (const stale of staleAssets) {
  if (fs.existsSync(stale)) fs.unlinkSync(stale);
}

function copyRecursive(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const srcPath = path.join(from, entry.name);
    const dstPath = path.join(to, entry.name);
    if (entry.isDirectory()) copyRecursive(srcPath, dstPath);
    else fs.copyFileSync(srcPath, dstPath);
  }
}
copyRecursive(path.join(nativeSrc, 'res'), path.join(srcMain, 'res'));

// Ensure Android app_name & title_activity_main are always synced to "Task"
const stringsPath = path.join(srcMain, 'res', 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml.replace(
    /<string name="app_name">.*?<\/string>/,
    '<string name="app_name">Task</string>'
  );
  stringsXml = stringsXml.replace(
    /<string name="title_activity_main">.*?<\/string>/,
    '<string name="title_activity_main">Task</string>'
  );
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
}

// 3. Ensure Kotlin plugin enabled and sync versionName/versionCode from package.json
const mobilePkg = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
const appVersion = String(mobilePkg.version || '1.0.0').trim();
const verParts = appVersion.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
const computedVersionCode = Math.max(
  1,
  (verParts[0] || 0) * 10000 + (verParts[1] || 0) * 100 + (verParts[2] || 0)
);

const appGradlePath = path.join(androidDir, 'app', 'build.gradle');
if (fs.existsSync(appGradlePath)) {
  let gradle = fs.readFileSync(appGradlePath, 'utf8');
  if (!gradle.includes("org.jetbrains.kotlin.android") && !gradle.includes("'kotlin-android'")) {
    gradle = gradle.replace(
      "apply plugin: 'com.android.application'",
      "apply plugin: 'com.android.application'\napply plugin: 'kotlin-android'"
    );
  }
  if (!gradle.includes('kotlinOptions')) {
    gradle = gradle.replace(
      'buildTypes {',
      `compileOptions {\n        sourceCompatibility JavaVersion.VERSION_21\n        targetCompatibility JavaVersion.VERSION_21\n    }\n    kotlinOptions {\n        jvmTarget = '21'\n    }\n    buildTypes {`
    );
  }
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${computedVersionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${appVersion}"`);
  fs.writeFileSync(appGradlePath, gradle, 'utf8');
}

const rootGradlePath = path.join(androidDir, 'build.gradle');
if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
  if (!rootGradle.includes('kotlin-gradle-plugin')) {
    rootGradle = rootGradle.replace(
      'dependencies {',
      "dependencies {\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.0.21'"
    );
    fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');
  }
}

const gradlePropsPath = path.join(androidDir, 'gradle.properties');
if (fs.existsSync(gradlePropsPath)) {
  let props = fs.readFileSync(gradlePropsPath, 'utf8');
  if (!props.includes('android.overridePathCheck=true')) {
    props += '\nandroid.overridePathCheck=true\n';
    fs.writeFileSync(gradlePropsPath, props, 'utf8');
  }
}

// 4. Deterministically write complete AndroidManifest.xml (idempotent, never corrupts MainActivity)
const manifestPath = path.join(srcMain, 'AndroidManifest.xml');
const manifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <application
        android:allowBackup="true"
        android:usesCleartextTraffic="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:supportsRtl="true"
        android:theme="@style/AppTheme">

        <activity
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode|navigation"
            android:name=".MainActivity"
            android:label="@string/title_activity_main"
            android:theme="@style/AppTheme.NoActionBarLaunch"
            android:launchMode="singleTask"
            android:exported="true">

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>

            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>

            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>

            <intent-filter>
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>

            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="image/*" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="text/*" />
                <data android:mimeType="application/json" />
                <data android:mimeType="application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
                <data android:mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
                <data android:mimeType="application/vnd.openxmlformats-officedocument.presentationml.presentation" />
                <data android:mimeType="application/msword" />
                <data android:mimeType="application/vnd.ms-excel" />
                <data android:mimeType="application/vnd.ms-powerpoint" />
                <data android:mimeType="application/octet-stream" />
            </intent-filter>
        </activity>

        <activity
            android:name=".ReminderPopupActivity"
            android:exported="false"
            android:theme="@style/Theme.Task.ReminderPopup"
            android:launchMode="singleTop"
            android:excludeFromRecents="true"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|uiMode" />

        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>

        <receiver
            android:name=".ExactReminderReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
                <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />
            </intent-filter>
        </receiver>
    </application>

    <!-- Permissions -->
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />
    <uses-permission android:name="android.permission.USE_EXACT_ALARM" />
    <uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
</manifest>
`;

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('[sync-android-native] 已写入完整 AndroidManifest.xml（含 MainActivity、分享菜单、精准闹钟与底部弹窗）');
