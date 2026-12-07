# Alexandria Hotline Bridge (Native Android APK)

Isolated native Android Kotlin bridge app (Android 8.0 / API 26 to Android 15 / API 35) for **Method 2: Hybrid Phone Hotline**.

- Streams real-time desk phone call states (`RINGING`, `ANSWERED`, `MISSED`, `ENDED`) to Supabase RPC `handle_android_hotline_event`.
- Resolves caller contact names locally via `ContactsContract.PhoneLookup`.
- Automatically sends Sinhala Unicode-safe multipart SMS with your `/voicemail?phone=...` link on missed calls.
- Runs 24/7 via a `dataSync` Foreground Service and auto-restarts after device reboot.

---

## Option 1: Cloud APK Build (Zero Local Setup — Recommended)

1. Push the repository to GitHub (or manually trigger the workflow).
2. Open **GitHub → Actions → `Build Alexandria Hotline Bridge APK`**.
3. Click **Run workflow** (or open the latest run triggered by changes under `apk/**`).
4. Once complete, download the **`Alexandria-Hotline-Bridge-APK`** artifact (`app-debug.apk`).
5. Transfer `app-debug.apk` to your desk Android phone and install it (allow *Install unknown apps*).

---

## Option 2: Local Android Studio Build

1. Open **Android Studio** → **Open** → select `apk/alexandria-hotline-bridge/`.
2. Wait for Gradle sync (JDK 17, AGP `8.7.3`, Kotlin `2.0.21`, compileSdk `35`).
3. Run **Build → Build Bundle(s) / APK(s) → Build APK(s)**, or from terminal inside `apk/alexandria-hotline-bridge/`:
   ```bash
   gradle assembleDebug
   ```
4. Output APK: `app/build/outputs/apk/debug/app-debug.apk`.

---

## First-Time Phone Setup

1. Open **Alexandria Hotline Bridge** on the desk Android phone.
2. Tap **Grant Permissions** (Phone State, Call Log, Contacts, Send SMS, Notifications).
3. Tap **Exempt Battery** so Android never puts the 24/7 bridge to sleep.
4. Enter your **Supabase URL**, **Supabase Anon Key**, **Webhook Secret** (`ALEXANDRIA-PHONE-2026`), and **Voicemail Base URL** (e.g. `https://your-site.vercel.app/voicemail`), then tap **💾 Save Configuration**.
5. Tap **📞 Test Ring** and verify the Live Caller ID popup appears in your PC Admin Dashboard (`Hotline & Voice Box`).
6. Tap **▶️ Start Hotline Bridge (24/7)**.
