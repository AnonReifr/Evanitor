//! Le fil entre deux apps : iroh, chiffré de bout en bout. Les deux passent par un relais public, qui ne peut rien lire :
//! aucune n'apprend l'adresse IP de l'autre, et aucun pare-feu n'est à ouvrir.
//! Le code d'invitation suffit : il donne à l'hôte son identité sur le réseau, et à l'ami la preuve qu'il est invité.
use std::time::Duration;

use iroh::endpoint::{Connection, RecvStream, SendStream, presets};
use iroh::{Endpoint, EndpointAddr, EndpointId, SecretKey};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::time::timeout;

use crate::error::{Res, app as fault};

const ALPN: &[u8] = b"jcs-team/1";
/// Un message : la fiche entière tient largement dedans.
const LARGEST: u32 = 4 * 1024 * 1024;
pub const LARGEST_FILE: usize = 25 * 1024 * 1024;
/// Sans 0, O, 1, I, L : on peut le dicter.
const LETTERS: &[u8; 31] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LENGTH: usize = 16;

// ───────────── Le code ─────────────
/// 16 signes tirés au hasard : 79 bits, impossible à deviner.
pub fn new_code() -> String {
    let mut out = String::new();
    while out.len() < LENGTH {
        // Au-delà de 248, le tirage favoriserait les premières lettres.
        out.extend(uuid::Uuid::new_v4().as_bytes().iter().enumerate().filter(|(i, b)| !matches!(i, 6 | 8) && **b < 248).map(|(_, b)| LETTERS[usize::from(*b) % LETTERS.len()] as char));
    }
    out.truncate(LENGTH);
    show(&out)
}
fn show(code: &str) -> String {
    code.as_bytes().chunks(4).map(|c| String::from_utf8_lossy(c)).collect::<Vec<_>>().join("-")
}
/// Un code recopié avec des espaces, en minuscules, dans une phrase ou au bout d'un lien d'invitation.
pub fn read_code(text: &str) -> Option<String> {
    let upper = text.to_uppercase();
    let plain = |t: &str| t.chars().filter(|c| !matches!(c, '-' | ' ' | '\u{a0}' | '\u{2010}'..='\u{2015}')).collect::<String>();
    let valid = |t: &str| t.len() == LENGTH && t.bytes().all(|b| LETTERS.contains(&b));
    std::iter::once(plain(upper.trim())).chain(upper.split(|c: char| c.is_whitespace() || matches!(c, '/' | '#')).map(|w| plain(w.trim_matches(|c: char| !c.is_ascii_alphanumeric())))).find(|t| valid(t)).map(|t| show(&t))
}
pub fn derive(what: &str, code: &str) -> [u8; 32] {
    Sha256::digest(format!("app.janitorcreator.studio team/1 {what} {code}")).into()
}
/// Ce que l'ami montre pour prouver qu'il a le code. Il ne part que vers l'hôte, dans le tuyau chiffré.
pub fn proof(code: &str) -> String {
    derive("guest", code).iter().map(|b| format!("{b:02x}")).collect()
}
/// Le nom du bot partagé pour Discord : il ne dit rien du code.
#[cfg(desktop)]
pub fn room_name(code: &str) -> String {
    derive("room", code)[..12].iter().map(|b| format!("{b:02x}")).collect()
}
fn host_key(code: &str) -> SecretKey {
    SecretKey::from_bytes(&derive("host", code))
}

// ───────────── La connexion ─────────────
fn lost<E>(_: E) -> crate::error::AppError {
    fault("The connection was lost.")
}
/// Essais : un relais sur cette machine, rien ne sort.
#[cfg(feature = "e2e")]
fn test_relay() -> Option<iroh::RelayUrl> {
    std::env::var("JCS_RELAY").ok().and_then(|u| u.parse().ok())
}
/// code : je suis l'hôte. Sans lui, une identité neuve à chaque fois.
pub async fn open(code: Option<&str>) -> Res<Endpoint> {
    let builder = Endpoint::builder(presets::N0);
    #[cfg(feature = "e2e")]
    let builder = match test_relay() {
        Some(url) => builder.clear_address_lookup().relay_mode(iroh::RelayMode::custom([url])),
        None => builder,
    };
    let builder = builder.clear_ip_transports().secret_key(code.map_or_else(SecretKey::generate, host_key));
    let builder = if code.is_some() { builder.alpns(vec![ALPN.to_vec()]) } else { builder };
    builder.bind().await.map_err(|e| fault(format!("Can’t open the connection: {e}")))
}
fn host_addr(code: &str) -> EndpointAddr {
    let id: EndpointId = host_key(code).public();
    #[cfg(feature = "e2e")]
    if let Some(url) = test_relay() {
        return EndpointAddr::new(id).with_relay_url(url);
    }
    EndpointAddr::new(id)
}
pub async fn call(endpoint: &Endpoint, code: &str) -> Res<Connection> {
    let nobody = || fault("Nobody answers this invitation. Check the link, or ask your friend to open Evanitor for a moment.");
    timeout(Duration::from_secs(25), endpoint.connect(host_addr(code), ALPN)).await.map_err(|_| nobody())?.map_err(|_| nobody())
}

// ───────────── Messages et fichiers ─────────────
pub async fn send(stream: &mut SendStream, message: &Value) -> Res<()> {
    let bytes = serde_json::to_vec(message)?;
    let size = u32::try_from(bytes.len()).ok().filter(|n| *n <= LARGEST).ok_or_else(|| fault("This change is too big to share."))?;
    stream.write_all(&size.to_be_bytes()).await.map_err(lost)?;
    stream.write_all(&bytes).await.map_err(lost)
}
pub async fn receive(stream: &mut RecvStream) -> Res<Value> {
    let mut size = [0; 4];
    stream.read_exact(&mut size).await.map_err(lost)?;
    let size = u32::from_be_bytes(size);
    if size > LARGEST {
        return Err(lost(()));
    }
    let mut bytes = vec![0; size as usize];
    stream.read_exact(&mut bytes).await.map_err(lost)?;
    serde_json::from_slice(&bytes).map_err(lost)
}
/// Un fichier : ce qu'il est, puis ses octets, dans son propre fil.
pub async fn send_file(link: &Connection, about: &Value, bytes: &[u8]) -> Res<()> {
    let mut stream = link.open_uni().await.map_err(lost)?;
    send(&mut stream, about).await?;
    stream.write_all(bytes).await.map_err(lost)?;
    stream.finish().map_err(lost)
}
pub async fn receive_file(stream: &mut RecvStream) -> Res<(Value, Vec<u8>)> {
    let about = receive(stream).await?;
    Ok((about, stream.read_to_end(LARGEST_FILE).await.map_err(lost)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_code_survives_being_copied_by_hand() {
        let code = new_code();
        assert_eq!(code.len(), 19);
        assert_ne!(code, new_code());
        assert_eq!(read_code(&code).as_ref(), Some(&code));
        assert_eq!(read_code(&format!("  {} ", code.to_lowercase().replace('-', " "))).as_ref(), Some(&code));
        assert_eq!(read_code(&format!("Join me: {code}!")).as_ref(), Some(&code));
        assert_eq!(read_code("ABCD-EFGH"), None);
        assert_eq!(read_code("https://janitorai.com"), None);
    }
    #[test]
    fn the_proof_is_not_the_key() {
        assert_ne!(proof("A"), proof("B"));
        assert_ne!(derive("host", "A"), derive("guest", "A"));
    }
}
