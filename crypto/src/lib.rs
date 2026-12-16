//! Thin binding over vodozemac's Olm. Every key, signature, encryption and decryption comes from
//! vodozemac; this file only converts types. Keep it that way: no cryptography belongs here.
use vodozemac::olm::{Account as OlmAccount, AccountPickle, OlmMessage, Session as OlmSession, SessionConfig, SessionPickle};
use vodozemac::{Curve25519PublicKey, Ed25519PublicKey, Ed25519Signature};
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

type Result<T> = std::result::Result<T, String>;
fn err<E: std::fmt::Display>(e: E) -> String { e.to_string() }
fn curve(k: &str) -> Result<Curve25519PublicKey> { Curve25519PublicKey::from_base64(k).map_err(err) }
fn storage_key(k: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    Ok(Zeroizing::new(k.try_into().map_err(|_| "Storage key must be 32 bytes".to_string())?))
}

/// One device's long-term identity.
#[wasm_bindgen]
pub struct Account(OlmAccount);

#[wasm_bindgen]
impl Account {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Account { Account(OlmAccount::new()) }

    /// Encrypted with `key` for storage on this device only.
    pub fn save(&self, key: &[u8]) -> Result<String> { Ok(self.0.pickle().encrypt(&*storage_key(key)?)) }
    pub fn load(saved: &str, key: &[u8]) -> Result<Account> {
        Ok(Account(OlmAccount::from_pickle(AccountPickle::from_encrypted(saved, &*storage_key(key)?).map_err(err)?)))
    }

    #[wasm_bindgen(js_name = identityKey)]
    pub fn identity_key(&self) -> String { self.0.identity_keys().curve25519.to_base64() }
    #[wasm_bindgen(js_name = signingKey)]
    pub fn signing_key(&self) -> String { self.0.identity_keys().ed25519.to_base64() }
    pub fn sign(&self, message: &str) -> String { self.0.sign(message.as_bytes()).to_base64() }

    /// New single-use public keys as a JSON array. Call `markPublished` once the server has them.
    #[wasm_bindgen(js_name = newOneTimeKeys)]
    pub fn new_one_time_keys(&mut self, count: usize) -> String {
        self.0.generate_one_time_keys(count.min(self.0.max_number_of_one_time_keys()));
        let keys: Vec<String> = self.0.one_time_keys().values().map(|k| k.to_base64()).collect();
        serde_json::to_string(&keys).expect("strings always serialise")
    }
    #[wasm_bindgen(js_name = markPublished)]
    pub fn mark_published(&mut self) { self.0.mark_keys_as_published(); }

    /// Start a conversation. Fails on an invalid or all-zero key.
    #[wasm_bindgen(js_name = startSession)]
    pub fn start_session(&self, their_identity_key: &str, their_one_time_key: &str) -> Result<Session> {
        self.0.create_outbound_session(SessionConfig::version_1(), curve(their_identity_key)?, curve(their_one_time_key)?)
            .map(Session).map_err(err)
    }
    /// Accept a conversation from its first message, which uses up one of our one-time keys.
    #[wasm_bindgen(js_name = acceptSession)]
    pub fn accept_session(&mut self, their_identity_key: &str, body: &[u8]) -> Result<Accepted> {
        let OlmMessage::PreKey(first) = OlmMessage::from_parts(0, body).map_err(err)? else {
            return Err("Not a first message".into());
        };
        let r = self.0.create_inbound_session(SessionConfig::version_1(), curve(their_identity_key)?, &first).map_err(err)?;
        Ok(Accepted { session: Some(Session(r.session)), text: String::from_utf8(r.plaintext).map_err(err)? })
    }
}

#[wasm_bindgen]
pub struct Accepted { session: Option<Session>, text: String }
#[wasm_bindgen]
impl Accepted {
    #[wasm_bindgen(getter)]
    pub fn text(&self) -> String { self.text.clone() }
    #[wasm_bindgen(js_name = takeSession)]
    pub fn take_session(&mut self) -> Result<Session> { self.session.take().ok_or_else(|| "Session already taken".into()) }
}

#[wasm_bindgen]
pub struct Encrypted { kind: usize, body: Vec<u8> }
#[wasm_bindgen]
impl Encrypted {
    /// 0 for messages that can open a session, 1 afterwards.
    #[wasm_bindgen(getter)]
    pub fn kind(&self) -> usize { self.kind }
    #[wasm_bindgen(getter)]
    pub fn body(&self) -> Vec<u8> { self.body.clone() }
}

/// An encrypted conversation with one device. Save it after every encrypt and decrypt.
#[wasm_bindgen]
pub struct Session(OlmSession);
#[wasm_bindgen]
impl Session {
    #[wasm_bindgen(getter)]
    pub fn id(&self) -> String { self.0.session_id() }
    pub fn encrypt(&mut self, text: &str) -> Result<Encrypted> {
        let (kind, body) = self.0.encrypt(text.as_bytes()).map_err(err)?.to_parts();
        Ok(Encrypted { kind, body })
    }
    pub fn decrypt(&mut self, kind: usize, body: &[u8]) -> Result<String> {
        let message = OlmMessage::from_parts(kind, body).map_err(err)?;
        String::from_utf8(self.0.decrypt(&message).map_err(err)?).map_err(err)
    }
    pub fn save(&self, key: &[u8]) -> Result<String> { Ok(self.0.pickle().encrypt(&*storage_key(key)?)) }
    pub fn load(saved: &str, key: &[u8]) -> Result<Session> {
        Ok(Session(OlmSession::from_pickle(SessionPickle::from_encrypted(saved, &*storage_key(key)?).map_err(err)?)))
    }
}

#[wasm_bindgen]
pub fn verify(signing_key: &str, message: &str, signature: &str) -> bool {
    let (Ok(k), Ok(s)) = (Ed25519PublicKey::from_base64(signing_key), Ed25519Signature::from_base64(signature)) else { return false };
    k.verify(message.as_bytes(), &s).is_ok()
}
