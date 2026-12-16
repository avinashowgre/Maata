# Changelog

## 0.7.0

### Added
- Homepage for visitors, with a request you can try. Invite links go straight to joining; members go straight to their chats.
- Invite links. Each member can have three. A link works once, expires after 7 days and can be cancelled. The code sits after the # in the address, so opening a link does not send it anywhere.
- People who joined through a member wait one day before inviting others. Unused links stop working if their creator is suspended or deletes the account.
- Moderators can create links, and see who invited a reported person and whom that person invited.
- On iPhone, an invite page explains adding Maata to the Home Screen before signing up.

### Decided
- Maata is text only. Photos, videos, files and calls are not planned. This replaces "moderated photos" in the v0.2 specification backlog.

## 0.6.0

### Added
- Runs on Cloudflare's free plan with permanent storage (`worker.mjs`, `wrangler.jsonc`, docs/CLOUDFLARE.md). Node hosting still works.
- All live browser tests now also run inside Cloudflare's runtime.

### Changed
- The rules moved from `server.mjs` to `core.mjs`, shared by both hosts. Behaviour is unchanged.
- With more than three tabs or devices open on one account, the oldest pauses its live connection instead of the newest being refused.

## 0.5.0

### Added
- End-to-end encryption of messages (Olm, through vodozemac 0.11.2). Keys are created on each device; the server relays ciphertext and refuses readable messages. There is no fallback.
- Safety code in the chat menu, to compare with the other person.
- A chat stops with a warning if the server presents different keys for someone.
- Messages interrupted by a crash or lost connection are sent once, when the app returns.

### Changed
- Reports carry the sender's signature on each message, and the server verifies it. Altered, forged or redirected messages are rejected.
- Accounts are tied to one device's keys. Accounts created before 0.5.0 must start again.

**Not independently reviewed. Do not advertise Maata as end-to-end encrypted yet.** See docs/E2EE-DESIGN.md.

## 0.4.0

### Added
- Live typing indicator, in the chat and the chat list. Relayed only inside an accepted, unblocked conversation, never stored, and forgotten after 5 seconds.
- Motion throughout: messages arrive from the sender's side, tabs slide the way you moved, the tab highlight glides, and two avatars meet when both people accept. All of it respects the phone's Reduce Motion setting.
- Dark mode in Profile > Appearance: Light (default), Dark or Match phone.
- The person who sent a request is told when it's accepted.

### Changed
- New visual system: floating glass tab bar with icons, grouped message bubbles, larger headings, bottom sheets instead of browser pop-ups, and a tidier Profile.
- End chat, Clear my copy, Report and Block moved into the chat's options menu.
- Home screen icon now matches the Maata logo.

## 0.3.1

### Fixed
- On iPhone, opening the keyboard no longer pushes the conversation off screen.
- Delete is no longer shown on every message. Tap a message to show "Delete for me"; it removes only your copy.

## 0.3.0

### Added
- Hybrid iPhone and Android app in `mobile/` (Capacitor 8), using the same client as the website, with Android back button, notch spacing, icons and splash screen.
- `MAATA_APP_ORIGINS`: origins of the installed apps allowed to use the chat API. The moderation API refuses them.
- Manual GitHub workflow that builds an Android test APK and, optionally, an iPhone simulator build.

Not yet compiled or run on a device. See `mobile/README.md` for App Store risks and remaining steps.

## 0.2.4

### Fixed
- Incoming messages now appear while you are typing. Drafts, focus and scroll position survive updates.
- Chat is full screen on phones, with the message box always visible.
- An ended session shows a clear notice and a way to start again, instead of trapping the user.
- Reports require an explicit evidence choice, confirm when sent, accept up to 100 long messages, and block first, so a failed report can no longer leave someone unblocked.
- Cancelled, expired and ended requests can be asked again. A decline stays final for the person who was declined; the person who declined can still reach out.
- Pilot sign-ups no longer stop at 20 per hour: a used invitation does not count towards the limit, only failed attempts do.
- New messages appear in every open tab of the same account.
- Writes cost what changed, not the size of the database.
- A missing static file returns 404 instead of 500.

### Added
- Unblock (Profile and chat), unread badges, message times, activity and profile buttons, search icon.
- Restricted users see the reason and end date, and can ask once per decision for a review. Moderators can uphold or lift it at `/admin.html`.
- Moderators see usernames, strike counts and earlier decisions.
- `MAATA_TRUST_PROXY`: number of trusted reverse proxies in front of Maata. Set it to `1` behind a single proxy so limits apply per tester. The proxy must append to `X-Forwarded-For`. Leave unset when there is no proxy.

### Storage format
State is now one encrypted row per record. A v0.2.3 database is upgraded automatically on first start and **cannot be opened by v0.2.3 afterwards**; copy the file first if you may need to go back.

### Still missing before a public launch
End-to-end encryption, real age assurance, staffed moderation, push notifications, device linking, and testing on real iPhones and Android phones. See BETA_HANDOFF.md.
