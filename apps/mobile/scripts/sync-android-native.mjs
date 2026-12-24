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

// 3. Ensure Kotlin plugin enabled in app/build.gradle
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

// 4. Patch AndroidManifest.xml with Share Intent filters + ExactReminderReceiver
const manifestPath = path.join(srcMain, 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');

// Remove previously injected widget receiver if present
if (manifest.includes('UrgentItemsWidgetProvider')) {
  manifest = manifest.replace(/\s*<receiver[\s\S]*?UrgentItemsWidgetProvider[\s\S]*?<\/receiver>/g, '');
}

if (!manifest.includes('android.intent.action.SEND')) {
  const shareFilters = `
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
        </activity>`;
  manifest = manifest.replace('</activity>', shareFilters);
}

if (!manifest.includes('android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n                <data android:scheme="content"')) {
  const viewFilters = `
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
        </activity>`;
  manifest = manifest.replace('</activity>', viewFilters);
}

const reminderPopupActivityBlock = `
        <activity
            android:name=".ReminderPopupActivity"
            android:exported="false"
            android:theme="@style/Theme.Task.ReminderPopup"
            android:launchMode="singleTop"
            android:excludeFromRecents="true"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|uiMode" />`;

if (manifest.includes('ReminderPopupActivity')) {
  manifest = manifest.replace(
    /<activity[\s\S]*?ReminderPopupActivity[\s\S]*?\/>/,
    reminderPopupActivityBlock.trim()
  );
} else {
  manifest = manifest.replace('</application>', `${reminderPopupActivityBlock}\n    </application>`);
}

const reminderReceiverBlock = `
        <receiver
            android:name=".ExactReminderReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
                <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />
            </intent-filter>
        </receiver>`;

if (manifest.includes('ExactReminderReceiver')) {
  manifest = manifest.replace(
    /<receiver[\s\S]*?ExactReminderReceiver[\s\S]*?<\/receiver>/,
    reminderReceiverBlock.trim()
  );
} else {
  manifest = manifest.replace('</application>', `${reminderReceiverBlock}\n    </application>`);
}

const requiredPermissions = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
];

for (const perm of requiredPermissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '<uses-permission android:name="android.permission.INTERNET" />',
      `<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="${perm}" />`
    );
  }
}

if (!manifest.includes('usesCleartextTraffic')) {
  manifest = manifest.replace(
    'android:allowBackup="true"',
    'android:allowBackup="true"\n        android:usesCleartextTraffic="true"'
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('[sync-android-native] 已注入系统分享菜单、精准闹钟提醒与 Task 图标配置');
