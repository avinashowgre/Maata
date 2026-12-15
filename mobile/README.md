# Maata for iPhone and Android

A [Capacitor](https://capacitorjs.com) 8 shell around the same client the website uses. `public/` stays the only copy of the interface; nothing is forked.

**Status:** the app bundle and server support are tested in Chromium with a stand-in for the native bridge. The native projects have not been compiled or run on a device yet.

## What you need
- A Maata server on **https**. The app holds the interface only; accounts and messages go through the server.
- Node 22. For Android: Android Studio 2025.2.1 or newer. For iPhone: a Mac with Xcode 26 or newer.

## 1. Let the server accept the app
```sh
MAATA_APP_ORIGINS=capacitor://localhost,https://localhost
```
Add this to the server's environment. These are the fixed origins of the iPhone and Android shells. The moderation API always refuses them.

## 2. Build
```sh
cd mobile
npm install
npm run build -- https://chat.example.com
npm run add:android    # first time only
npm run android        # opens Android Studio; press Run
npm run add:ios        # first time only, Mac
npm run ios            # opens Xcode; choose your team, press Run
```
Commit the generated `android/` and `ios/` folders and `package-lock.json`. After changing anything in `public/`, run `build` again, then `npm run sync`.

No Android Studio? In GitHub, open Actions > Mobile test builds > Run workflow, enter the server address, and download the APK.

### Trying it against your own computer (Android)
Start the server with `MAATA_APP_ORIGINS=https://localhost npm start`, run `adb reverse tcp:4173 tcp:4173`, then `npm run build -- http://127.0.0.1:4173` and `npm run android`. Never ship an `http://` build.

## Before a store release
- **Choose the app ID.** `app.maata.chat` in `capacitor.config.js` is a placeholder and is permanent once published.
- **App Store risk.** Apple guideline 1.2 says apps used primarily for random or anonymous chat do not belong on the App Store. It also asks for filtering of objectionable content and published contact details, which Maata does not have.
- **Push notifications** are not included. Without them, nobody is alerted while the app is closed. They need Firebase and Apple Developer accounts.
- **Backups.** Android backup of chats is turned off by `scripts/harden-android.mjs`. An iPhone's own iCloud or computer backup may still include local chats; excluding them needs native code.
- The session token is in web storage. Move it to Keychain/Keystore before handling real conversations.
- Every release gate in [BETA_HANDOFF.md](../BETA_HANDOFF.md) still applies.
