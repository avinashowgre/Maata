# End-to-end encryption design (draft 2)

**Status: implemented and tested in Chromium. Not independently reviewed.**

## Goal
Only the two people in a chat can read its messages. The server relays data it cannot read, and the app refuses to send if encryption is unavailable. There is no fallback to readable messages.

## Protocol and library
Olm (a Double Ratchet protocol) through `vodozemac`, pinned to exactly 0.11.2. `crypto/` is a thin binding and contains no cryptography of its own.

- vodozemac had one independent audit, in 2022. Later versions and our binding are not covered by it.
- In February 2026 a researcher reported that it accepted all-zero keys. Fixed in 0.10.0. We test for it.
- RUSTSEC-2026-0451 (old keys left in memory) is fixed in 0.11.2.
- Olm version 1 shortens each message's authentication tag to 8 bytes. Matrix accepts this trade-off; our reviewer should confirm that we do.

## Flow
1. Sign-up creates an identity on the device. Private keys never leave it.
2. The device gives the server its public keys and a batch of signed single-use keys, and tops them up.
3. When a request is accepted, the first sender takes one single-use key and starts the session.
4. Each message is signed, then encrypted. The signed content names the sender, recipient and message id, so it cannot be moved to another chat.
5. The recipient decrypts, checks the signature, saves the message and the new session state together, and only then tells the server to delete its copy.

## Knowing who you are talking to
The server hands out public keys, so a dishonest server could hand out its own. Each chat therefore gets a **safety code** made from both people's keys, to compare in person or over a call. If someone's keys change, the chat says so and waits for confirmation.

## Reports
The server can no longer vouch for text it never saw. The reporter's device submits the chosen messages with the sender's signatures, and the server checks them against the sender's registered key. A message with a bad signature is rejected on arrival, so nobody can send something unreportable. The server cannot tell whether a reporter's own messages were ever delivered, or whether the conversation is complete; moderators are told this.

Cost: a signed message is lasting proof of who wrote it. We accept that so reports can be trusted, and should tell users.

## What this does not protect
- Usernames, requests, blocks and typing signals, which the server handles.
- Who talks to whom, when, how often and roughly how long messages are (sizes are rounded up to 256-character steps).
- Messages on an unlocked or infected phone.
- The website against a dishonest server, which could send altered code. The installed app is stronger because its code ships inside it.
- Chats on a lost phone. There is no recovery, by design.

## Stages
1. Encryption core, compiled and tested. *Done.*
2. Server: public key storage, single-use key hand-out, ciphertext-only messages, signed reports. *Done.*
3. App: key creation and storage, encrypted sending and receiving, safety codes, key-change warnings. *Done.*
4. Full tests in real browsers and the Android app, including restarts, two tabs and lost messages. *Done in Chromium. Safari on iPhone and the Android app still to do on real devices.*
5. Independent security review. Only after this should Maata be described as end-to-end encrypted.

Device linking by QR code comes later and needs its own design.

## Questions for the reviewer
1. Signing inside an Olm message removes deniability. Is the signed content bound tightly enough?
2. Up to five sessions are kept per person to handle both sides starting at once. Is choosing the last one that decrypted safe?
3. A message that fails to unlock makes the next reply start a new session. Can a dishonest server abuse this beyond using up single-use keys?
4. Stored keys are encrypted with a non-extractable browser key. That does not stop malicious code running in the page.
5. The server issues account ids and keys together and an account's keys never change. First contact still relies on comparing safety codes.
6. Single-use keys can run out. Sending then fails with a message rather than falling back to a reusable key.
