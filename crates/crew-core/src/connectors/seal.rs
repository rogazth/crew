//! Sealing what a change of vault carries, end to end
//! (`docs/proposals/workspaces-multi-entorno.md`, 3.9).
//!
//! The machine that becomes the vault makes a key pair for one move and hands
//! the window its public half; the old vault seals the grants to it and only
//! the new one opens them. Whoever carries the box between them (the window,
//! the network) sees only ciphertext: X25519 between an ephemeral key of the
//! sender and the receiver's, HKDF-SHA256 over the shared secret and both
//! public keys, and ChaCha20-Poly1305 with that key. Every box has its own
//! ephemeral key, so its key seals once and the nonce can be fixed.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use hkdf::Hkdf;
use sha2::Sha256;
use x25519_dalek::{PublicKey, SharedSecret, StaticSecret};
use zeroize::Zeroizing;

const INFO: &[u8] = b"crew vault move v1";
const KEY_BYTES: usize = 32;
const TAG_BYTES: usize = 16;

/// The receiving machine's key pair for one move. Its secret never leaves the
/// daemon that made it, nor its memory, and is wiped when it is let go.
pub struct Opener {
    secret: StaticSecret,
}

impl Opener {
    pub fn new() -> Self {
        Opener { secret: secret() }
    }

    /// The public half, base64url, for the window to carry to the old vault.
    pub fn public(&self) -> String {
        URL_SAFE_NO_PAD.encode(PublicKey::from(&self.secret).as_bytes())
    }

    /// Opens what was sealed to this key, and ends it: one key, one box.
    pub fn open(self, sealed: &str) -> Result<Zeroizing<Vec<u8>>, String> {
        let bytes = URL_SAFE_NO_PAD.decode(sealed).map_err(|_| "The sealed accounts are not base64".to_string())?;
        if bytes.len() < KEY_BYTES + TAG_BYTES {
            return Err("The sealed accounts are cut short".into());
        }
        let (theirs, ciphertext) = bytes.split_at(KEY_BYTES);
        let theirs = PublicKey::from(<[u8; KEY_BYTES]>::try_from(theirs).map_err(|_| "A bad key".to_string())?);
        let ours = PublicKey::from(&self.secret);
        cipher(&self.secret.diffie_hellman(&theirs), &theirs, &ours)?
            .decrypt(Nonce::from_slice(&[0; 12]), ciphertext)
            .map(Zeroizing::new)
            .map_err(|_| "The sealed accounts don't open with this key".into())
    }
}

impl Default for Opener {
    fn default() -> Self {
        Self::new()
    }
}

/// Seals `plain` to the receiver's public key (base64url): an ephemeral key
/// of its own, then the ciphertext.
pub fn seal(to: &str, plain: &[u8]) -> Result<String, String> {
    let theirs = URL_SAFE_NO_PAD.decode(to).ok().and_then(|b| <[u8; KEY_BYTES]>::try_from(b).ok()).ok_or("A bad public key")?;
    let theirs = PublicKey::from(theirs);
    let mine = secret();
    let ours = PublicKey::from(&mine);
    let sealed = cipher(&mine.diffie_hellman(&theirs), &ours, &theirs)?
        .encrypt(Nonce::from_slice(&[0; 12]), plain)
        .map_err(|_| "Couldn't seal the accounts".to_string())?;
    let mut out = ours.as_bytes().to_vec();
    out.extend(sealed);
    Ok(URL_SAFE_NO_PAD.encode(out))
}

fn secret() -> StaticSecret {
    StaticSecret::from(*Zeroizing::new(rand::random::<[u8; KEY_BYTES]>()))
}

/// The key both sides derive: the shared secret, bound to who sent and who
/// received. A public key that forces the secret to a known value is refused,
/// or whoever carries the box could choose one and open it.
fn cipher(shared: &SharedSecret, sender: &PublicKey, receiver: &PublicKey) -> Result<ChaCha20Poly1305, String> {
    if !shared.was_contributory() {
        return Err("A bad public key".into());
    }
    let mut salt = sender.as_bytes().to_vec();
    salt.extend(receiver.as_bytes());
    let mut key = Zeroizing::new([0u8; KEY_BYTES]);
    Hkdf::<Sha256>::new(Some(&salt), shared.as_bytes()).expand(INFO, &mut *key).expect("32 bytes is a valid length");
    Ok(ChaCha20Poly1305::new(Key::from_slice(&*key)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_key_it_was_sealed_to_opens_it() {
        let opener = Opener::new();
        let sealed = seal(&opener.public(), b"refresh tokens").unwrap();
        assert!(!String::from_utf8_lossy(&URL_SAFE_NO_PAD.decode(&sealed).unwrap()).contains("refresh"));
        assert!(Opener::new().open(&sealed).is_err(), "another key can't open it");
        assert_eq!(opener.open(&sealed).unwrap().as_slice(), b"refresh tokens");
    }

    #[test]
    fn a_changed_box_doesnt_open() {
        for at in [0, 40] {
            let opener = Opener::new();
            let mut bytes = URL_SAFE_NO_PAD.decode(seal(&opener.public(), b"refresh tokens").unwrap()).unwrap();
            bytes[at] ^= 1;
            assert!(opener.open(&URL_SAFE_NO_PAD.encode(bytes)).is_err());
        }
        assert!(Opener::new().open("AAAA").is_err());
        assert!(Opener::new().open("not base64!").is_err());
    }

    #[test]
    fn a_key_whose_secret_anyone_knows_is_refused() {
        assert!(seal("not a key", b"x").is_err());
        assert!(seal(&URL_SAFE_NO_PAD.encode([0u8; 32]), b"x").is_err(), "the zero key makes a known secret");
        let boxed = URL_SAFE_NO_PAD.encode([0u8; 64]);
        assert!(Opener::new().open(&boxed).is_err());
    }
}
