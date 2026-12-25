//! La boîte aux lettres d'un partage, pour quand l'autre n'est pas là. Ce sont des relais Nostr publics et gratuits, faits pour
//! garder des messages : aucun serveur à moi, aucun compte. Tout part compressé puis chiffré avec une clé tirée du code
//! d'invitation : un relais ne voit ni le texte, ni qui écrit, ni ce qui est partagé.
//! Chacun a sa case (« owner », ou le numéro d'un ami). Une nouvelle lettre remplace l'ancienne : rien ne s'empile.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::sync::LazyLock;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use futures_util::{SinkExt, StreamExt};
use k256::schnorr::SigningKey;
use k256::schnorr::signature::hazmat::PrehashSigner;
use parking_lot::Mutex;
use ring::aead;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::watch;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;

use super::net::derive;
use crate::error::{Res, app as fault};
use crate::util::{Js, now_ms, sleep};

/// Plusieurs, pour qu'une panne de l'un ne perde rien.
#[cfg(not(feature = "e2e"))]
fn relays() -> Vec<String> {
    PUBLIC.iter().map(|r| (*r).to_owned()).collect()
}
const PUBLIC: [&str; 4] = ["wss://relay.primal.net", "wss://nos.lol", "wss://offchain.pub", "wss://relay.nostr.net"];
/// Essais : une boîte sur cette machine ; sans elle, rien ne sort.
#[cfg(feature = "e2e")]
fn relays() -> Vec<String> {
    match std::env::var("JCS_POST").as_deref() {
        Ok("public") => PUBLIC.iter().map(|r| (*r).to_owned()).collect(),
        Ok(urls) if !urls.is_empty() => urls.split(',').map(str::to_owned).collect(),
        _ => Vec::new(),
    }
}
/// Un message remplaçable, à l'usage des applications (NIP-78).
const KIND: u64 = 30078;
/// Les relais refusent un message de plus de 64 Ko : le reste suit dans d'autres.
const PIECE: usize = 32 * 1024;
const MOST_PIECES: usize = 24;
/// Une fois ouverte, une lettre ne dépasse pas ceci : pas de surprise compressée.
const LARGEST: u64 = 8 * 1024 * 1024;
/// Un relais efface ce que personne n'a renouvelé.
pub const KEPT_DAYS: i64 = 60;
const MOST_SLOTS: usize = 40;

// ───────────── Les clés ─────────────
struct Keys {
    sign: SigningKey,
    public: String,
    seal: aead::LessSafeKey,
    slots: [u8; 32],
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
impl Keys {
    fn new(code: &str) -> Res<Self> {
        let sign = SigningKey::from_slice(&derive("post", code)).map_err(|_| fault("This invitation can’t be used."))?;
        let public = hex(&sign.verifying_key().to_bytes());
        let seal = aead::UnboundKey::new(&aead::AES_256_GCM, &derive("seal", code)).map_err(|_| fault("This invitation can’t be used."))?;
        Ok(Self { sign, public, seal: aead::LessSafeKey::new(seal), slots: derive("slot", code) })
    }
    /// L'adresse d'un morceau de lettre. Elle ne dit rien de sa case.
    fn address(&self, slot: &str, piece: usize) -> String {
        hex(&Sha256::new().chain_update(self.slots).chain_update(format!("{slot}/{piece}")).finalize()[..16])
    }
    fn lock(&self, address: &str, plain: &[u8]) -> Res<String> {
        // Au hasard : la même clé ferme peu de lettres, jamais deux fois avec le même numéro.
        let nonce: [u8; 12] = uuid::Uuid::new_v4().as_bytes().iter().chain(uuid::Uuid::new_v4().as_bytes()).enumerate().filter(|(i, _)| !matches!(i % 16, 6 | 8)).map(|(_, b)| *b).take(12).collect::<Vec<_>>().try_into().unwrap_or_default();
        let mut sealed = plain.to_vec();
        self.seal.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::from(address.as_bytes()), &mut sealed).map_err(|_| fault("This change couldn’t be sealed."))?;
        Ok(BASE64.encode([nonce.as_slice(), &sealed].concat()))
    }
    fn unlock(&self, address: &str, text: &str) -> Option<Vec<u8>> {
        let mut all = BASE64.decode(text).ok()?;
        let nonce: [u8; 12] = all.get(..12)?.try_into().ok()?;
        let plain = self.seal.open_in_place(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::from(address.as_bytes()), all.get_mut(12..)?).ok()?;
        Some(plain.to_vec())
    }
    fn event(&self, address: &str, content: &str, at: i64) -> Res<(String, String)> {
        let tags = json!([["d", address], ["expiration", (at + KEPT_DAYS * 86_400).to_string()]]);
        let id: [u8; 32] = Sha256::digest(json!([0, self.public, at, KIND, tags, content]).to_string()).into();
        let sig = self.sign.sign_prehash(&id).map_err(|_| fault("This change couldn’t be signed."))?;
        let event = json!({ "id": hex(&id), "pubkey": self.public, "created_at": at, "kind": KIND, "tags": tags, "content": content, "sig": hex(&sig.to_bytes()) });
        Ok((hex(&id), json!(["EVENT", event]).to_string()))
    }
}

// ───────────── Une lettre en morceaux ─────────────
/// En tête de chaque morceau : le numéro de la lettre (son heure), le rang du morceau, leur nombre, puis la case.
fn cut(slot: &str, number: u64, body: &Value) -> Res<Vec<Vec<u8>>> {
    let mut packed = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
    packed.write_all(body.to_string().as_bytes())?;
    let packed = packed.finish()?;
    let count = packed.len().div_ceil(PIECE);
    if count > MOST_PIECES || slot.len() > 64 {
        return Err(fault("This is too big to wait for your friend: it goes through when you’re both here."));
    }
    Ok(packed.chunks(PIECE).enumerate().map(|(i, data)| [&number.to_be_bytes()[..], &[i as u8, count as u8, slot.len() as u8], slot.as_bytes(), data].concat()).collect())
}
struct Piece {
    number: u64,
    index: usize,
    count: usize,
    slot: String,
    data: Vec<u8>,
}
fn piece(plain: &[u8]) -> Option<Piece> {
    let (number, rest) = plain.split_first_chunk::<8>()?;
    let ([index, count, size], rest) = rest.split_first_chunk::<3>()?;
    let (slot, data) = rest.split_at_checked(usize::from(*size))?;
    let (index, count) = (usize::from(*index), usize::from(*count));
    (index < count && count <= MOST_PIECES).then_some(())?;
    Some(Piece { number: u64::from_be_bytes(*number), index, count, slot: String::from_utf8(slot.to_vec()).ok()?, data: data.to_vec() })
}
fn join(pieces: &[Option<Vec<u8>>]) -> Option<Value> {
    let packed: Vec<u8> = pieces.iter().map(Option::as_deref).collect::<Option<Vec<_>>>()?.concat();
    let mut text = Vec::new();
    flate2::read::DeflateDecoder::new(packed.as_slice()).take(LARGEST).read_to_end(&mut text).ok()?;
    serde_json::from_slice(&text).ok()
}

// ───────────── Ce qui attend ─────────────
#[derive(Default)]
struct Slot {
    /// La dernière lettre entière, et son numéro.
    number: u64,
    letter: Value,
    /// Celles dont il manque un morceau.
    partial: BTreeMap<u64, Vec<Option<Vec<u8>>>>,
}
struct Case {
    keys: Keys,
    slots: HashMap<String, Slot>,
    /// Date du dernier message vu ou envoyé à chaque adresse : le suivant doit être plus récent.
    stamps: HashMap<String, i64>,
    /// Les adresses d'une lettre plus longue : vidées quand la suivante est plus courte.
    pieces: HashMap<String, usize>,
}
#[derive(Default)]
struct Office {
    cases: BTreeMap<String, Case>,
    /// Adresse → (numéro du message, message prêt à partir).
    out: BTreeMap<String, (String, String)>,
    /// Les messages qu'au moins un relais a gardés.
    kept: HashSet<String>,
    connected: usize,
    started: bool,
}
static OFFICE: LazyLock<Mutex<Office>> = LazyLock::new(Mutex::default);
/// Sonne quand il y a quelque chose à envoyer ou une case de plus à suivre.
static BELL: LazyLock<watch::Sender<u64>> = LazyLock::new(|| watch::channel(0).0);
fn ring_bell() {
    BELL.send_modify(|n| *n += 1);
}
/// Au moins un relais répond : ce que j'écris attendra l'autre.
pub fn online() -> bool {
    OFFICE.lock().connected > 0
}
/// Suit les lettres de ce partage.
pub fn watch(id: &str, code: &str) -> Res<()> {
    let keys = Keys::new(code)?;
    let mut office = OFFICE.lock();
    if office.cases.get(id).is_some_and(|c| c.keys.public == keys.public) {
        return Ok(());
    }
    office.cases.insert(id.to_owned(), Case { keys, slots: HashMap::new(), stamps: HashMap::new(), pieces: HashMap::new() });
    if !office.started {
        office.started = true;
        for url in relays() {
            tauri::async_runtime::spawn(carry(url));
        }
    }
    drop(office);
    ring_bell();
    Ok(())
}
pub fn unwatch(id: &str) {
    OFFICE.lock().cases.remove(id);
    ring_bell();
}
/// Dépose une lettre dans une case. Rend les messages à voir gardés : kept().
pub fn put(id: &str, slot: &str, body: &Value) -> Res<Vec<String>> {
    let mut office = OFFICE.lock();
    let Office { cases, out, .. } = &mut *office;
    let case = cases.get_mut(id).ok_or_else(|| fault("This is no longer shared."))?;
    let now = now_ms();
    let mut pieces = cut(slot, now as u64, body)?;
    let count = pieces.len();
    // Les morceaux de trop de la lettre d'avant s'effacent.
    pieces.resize(count.max(case.pieces.get(slot).copied().unwrap_or(0)), Vec::new());
    let mut ids = Vec::new();
    for (i, plain) in pieces.iter().enumerate() {
        let address = case.keys.address(slot, i);
        let at = (now / 1000).max(case.stamps.get(&address).map_or(0, |last| last + 1));
        let content = if plain.is_empty() { String::new() } else { case.keys.lock(&address, plain)? };
        let (event, text) = case.keys.event(&address, &content, at)?;
        case.stamps.insert(address.clone(), at);
        out.insert(address, (event.clone(), text));
        ids.push(event);
    }
    case.pieces.insert(slot.to_owned(), count);
    drop(office);
    ring_bell();
    Ok(ids)
}
pub fn kept(ids: &[String]) -> bool {
    let office = OFFICE.lock();
    ids.iter().all(|id| office.kept.contains(id))
}
/// Les cases qui contiennent quelque chose.
pub fn slots(id: &str) -> Vec<String> {
    OFFICE.lock().cases.get(id).map(|c| c.slots.keys().cloned().collect()).unwrap_or_default()
}
/// La dernière lettre d'une case.
pub fn latest(id: &str, slot: &str) -> Option<Value> {
    OFFICE.lock().cases.get(id).and_then(|c| c.slots.get(slot)).filter(|s| s.number > 0).map(|s| s.letter.clone())
}
/// Ce que l'hôte a laissé, pour quelqu'un qui arrive en son absence.
pub async fn peek(code: &str) -> Option<Value> {
    let id = format!("peek:{}", uuid::Uuid::new_v4());
    watch(&id, code).ok()?;
    let mut found = None;
    for _ in 0..50 {
        sleep(200).await;
        found = latest(&id, super::OWNER);
        if found.is_some() {
            break;
        }
    }
    unwatch(&id);
    found
}

// ───────────── Un relais ─────────────
type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
async fn dial(url: &str) -> Option<Socket> {
    crate::net::crypto();
    timeout(Duration::from_secs(20), tokio_tungstenite::connect_async(url)).await.ok()?.ok().map(|(socket, _)| socket)
}
/// Plus rien de partagé, et ce relais a tout reçu : inutile de rester en ligne.
fn idle(done: &HashSet<String>) -> bool {
    let office = OFFICE.lock();
    office.cases.is_empty() && office.out.values().all(|(id, _)| done.contains(id))
}
async fn carry(url: String) {
    // Ce à quoi ce relais a déjà répondu.
    let (mut pause, mut done) = (5, HashSet::new());
    loop {
        let mut bell = BELL.subscribe();
        if idle(&done) {
            let _ = bell.changed().await;
            continue;
        }
        if let Some(socket) = dial(&url).await {
            count(1);
            let long = deliver(socket, &mut done).await;
            count(-1);
            if long {
                pause = 5;
            }
        }
        sleep(pause * 1000).await;
        pause = (pause * 2).min(300);
    }
}
fn count(by: isize) {
    let mut office = OFFICE.lock();
    let before = office.connected;
    office.connected = before.saturating_add_signed(by);
    let news = (before == 0) != (office.connected == 0);
    drop(office);
    if news {
        super::tell();
    }
}
/// Vrai si le relais a répondu.
async fn deliver(mut socket: Socket, done: &mut HashSet<String>) -> bool {
    let mut bell = BELL.subscribe();
    let (mut asked, mut sent, mut answered) = (Vec::new(), HashSet::<String>::new(), false);
    // Trop vite pour lui : il dit d'attendre.
    let mut hold: Option<tokio::time::Instant> = None;
    let mut beat = tokio::time::interval(Duration::from_secs(40));
    let mut silent = 0;
    loop {
        let (authors, letters) = {
            let office = OFFICE.lock();
            let authors: Vec<String> = office.cases.values().map(|c| c.keys.public.clone()).collect();
            let letters: Vec<(String, String)> = office.out.values().filter(|(id, _)| !done.contains(id) && !sent.contains(id)).cloned().collect();
            (authors, letters)
        };
        if idle(done) {
            let _ = socket.close(None).await;
            return true;
        }
        if authors != asked {
            if !authors.is_empty() && socket.send(Message::text(json!(["REQ", "team", { "kinds": [KIND], "authors": authors }]).to_string())).await.is_err() {
                return answered;
            }
            asked = authors;
        }
        if hold.is_none_or(|until| tokio::time::Instant::now() >= until) {
            hold = None;
            for (id, text) in letters {
                if socket.send(Message::text(text)).await.is_err() {
                    return answered;
                }
                sent.insert(id);
            }
        }
        tokio::select! {
            _ = bell.changed() => {}
            _ = beat.tick() => {
                silent += 1;
                if silent > 3 || socket.send(Message::Ping(Vec::new().into())).await.is_err() {
                    return answered;
                }
            }
            news = socket.next() => {
                let Some(Ok(message)) = news else { return answered };
                silent = 0;
                let Message::Text(text) = message else { continue };
                let Ok(said) = serde_json::from_str::<Value>(&text) else { continue };
                answered = true;
                match said[0].str() {
                    "EVENT" => read(&said[2]),
                    "OK" if said[2].is_true() || said[3].str().starts_with("duplicate") || said[3].str().starts_with("replaced") => {
                        done.insert(said[1].text());
                        OFFICE.lock().kept.insert(said[1].text());
                    }
                    "OK" if said[3].str().starts_with("rate-limited") => {
                        sent.remove(said[1].str());
                        hold = Some(tokio::time::Instant::now() + Duration::from_secs(60));
                    }
                    "OK" => {
                        done.insert(said[1].text());
                        eprintln!("Mailbox: {}", said[3].str().chars().take(120).collect::<String>());
                    }
                    _ => {}
                }
            }
        }
    }
}
/// Un message d'un relais : seul celui que ma clé ouvre compte.
fn read(event: &Value) {
    let address = event["tags"].items().iter().find(|t| t[0] == "d").map(|t| t[1].text()).unwrap_or_default();
    let mut office = OFFICE.lock();
    let mut news = Vec::new();
    for (id, case) in office.cases.iter_mut().filter(|(_, c)| event["pubkey"] == c.keys.public.as_str()) {
        let stamp = case.stamps.entry(address.clone()).or_default();
        // Une date très en avance bloquerait la case : elle n'est pas de nous.
        *stamp = (*stamp).max(event["created_at"].as_i64().unwrap_or(0).min(now_ms() / 1000 + 900));
        let Some(p) = case.keys.unlock(&address, event["content"].str()).and_then(|plain| piece(&plain)) else { continue };
        if case.keys.address(&p.slot, p.index) != address || (!case.slots.contains_key(&p.slot) && case.slots.len() >= MOST_SLOTS) {
            continue;
        }
        let pieces = case.pieces.entry(p.slot.clone()).or_default();
        *pieces = (*pieces).max(p.count);
        let slot = case.slots.entry(p.slot.clone()).or_default();
        if p.number <= slot.number {
            continue;
        }
        let parts = slot.partial.entry(p.number).or_insert_with(|| vec![None; p.count]);
        if parts.len() != p.count {
            continue;
        }
        parts[p.index] = Some(p.data);
        if let Some(letter) = join(parts) {
            slot.number = p.number;
            slot.letter = letter.clone();
            slot.partial.retain(|n, _| *n > p.number);
            news.push((id.clone(), p.slot, letter));
        } else if slot.partial.len() > 4 {
            slot.partial.pop_first();
        }
    }
    drop(office);
    for (id, slot, letter) in news {
        super::away::letter(&id, &slot, &letter);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use k256::schnorr::signature::hazmat::PrehashVerifier;

    #[test]
    fn a_long_letter_comes_back_whole_and_only_with_the_code() {
        let (mine, other) = (Keys::new("AAAA").unwrap(), Keys::new("BBBB").unwrap());
        // Du texte qui se compresse mal, pour remplir plusieurs morceaux.
        let text: String = (0..6000).map(|_| uuid::Uuid::new_v4().to_string()).collect();
        let body = json!({ "doc": { "title": "Mika", "text": text } });
        let pieces = cut("owner", 7, &body).unwrap();
        assert!(pieces.len() > 2);
        let mut back = vec![None; pieces.len()];
        for (i, plain) in pieces.iter().enumerate().rev() {
            assert!(join(&back).is_none());
            let address = mine.address("owner", i);
            let sealed = mine.lock(&address, plain).unwrap();
            assert!(sealed.len() < 60_000 && !sealed.contains("Mika"));
            assert!(other.unlock(&address, &sealed).is_none() && mine.unlock(&mine.address("owner", i + 1), &sealed).is_none());
            let p = piece(&mine.unlock(&address, &sealed).unwrap()).unwrap();
            assert_eq!((p.number, p.index, p.slot.as_str()), (7, i, "owner"));
            back[p.index] = Some(p.data);
        }
        assert_eq!(join(&back), Some(body));
        assert!(piece(&[0; 5]).is_none() && piece(&[0; 11]).is_none());
    }
    #[test]
    fn the_signature_is_the_one_relays_expect() {
        let keys = Keys::new("AAAA").unwrap();
        let (id, text) = keys.event("abc", "x\"é\n", 1_700_000_000).unwrap();
        let event = &serde_json::from_str::<Value>(&text).unwrap()[1];
        let bytes = |hex: &str| (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect::<Vec<_>>();
        assert_eq!(event["id"], id.as_str());
        let sig = k256::schnorr::Signature::try_from(bytes(event["sig"].str()).as_slice()).unwrap();
        assert!(keys.sign.verifying_key().verify_prehash(&bytes(&id), &sig).is_ok());
    }
}
