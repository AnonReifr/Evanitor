//! Petites aides communes : lecture de JSON comme en JavaScript, dates, adresses, noms de fichiers.
use serde_json::{Map, Value, json};
use tauri::Url;

pub type Json = Map<String, Value>;

/// Nombre JSON sans « .0 » : l'interface et Janitor attendent des entiers écrits comme des entiers.
pub fn number(n: f64) -> Value {
    if !n.is_finite() {
        Value::Null
    } else if n.fract() == 0.0 && n.abs() < 9e15 {
        json!(n as i64)
    } else {
        json!(n)
    }
}
pub fn opt_number(n: Option<f64>) -> Value {
    n.map_or(Value::Null, number)
}

pub trait Js {
    /// Texte, ou nombre écrit en texte ; vide pour le reste.
    fn text(&self) -> String;
    /// Nombre, ou texte qui en contient un.
    fn num(&self) -> Option<f64>;
    fn is_true(&self) -> bool;
    fn items(&self) -> &[Value];
    fn str(&self) -> &str;
    fn opt_text(&self) -> Option<String>;
    /// Objet, vide si ce n'en est pas un.
    fn object(&self) -> Json;
    /// Vrai comme en JavaScript.
    fn truthy(&self) -> bool;
}
impl Js for Value {
    fn text(&self) -> String {
        match self {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.as_f64().map(|f| number(f).to_string()).unwrap_or_default(),
            _ => String::new(),
        }
    }
    fn num(&self) -> Option<f64> {
        match self {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.replace(',', "").trim().parse::<f64>().ok().filter(|n| n.is_finite()),
            _ => None,
        }
    }
    fn is_true(&self) -> bool {
        self == &Value::Bool(true)
    }
    fn items(&self) -> &[Value] {
        self.as_array().map_or(&[], Vec::as_slice)
    }
    fn str(&self) -> &str {
        self.as_str().unwrap_or("")
    }
    fn opt_text(&self) -> Option<String> {
        Some(self.text()).filter(|t| !t.is_empty())
    }
    fn object(&self) -> Json {
        self.as_object().cloned().unwrap_or_default()
    }
    fn truthy(&self) -> bool {
        match self {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::Number(n) => n.as_f64() != Some(0.0),
            Value::String(s) => !s.is_empty(),
            _ => true,
        }
    }
}
/// Listes de textes : « ["a", {name: "b"}] » → a, b.
/// Le premier de ces champs qui porte un texte.
pub fn first_text(value: &Value, keys: &[&str]) -> String {
    keys.iter().map(|k| value[*k].text()).find(|t| !t.is_empty()).unwrap_or_default()
}
pub fn to_list(value: &Value) -> Vec<String> {
    value.items().iter().map(|v| v.opt_text().unwrap_or_else(|| v["name"].text())).filter(|t| !t.is_empty()).collect()
}
/// Ajoute ou remplace des champs, comme { ...a, ...b }.
pub fn merge(mut base: Value, more: Value) -> Value {
    if let (Some(a), Value::Object(b)) = (base.as_object_mut(), more) {
        a.extend(b);
    }
    base
}

/// Longueur et coupe comptées comme en JavaScript.
pub fn js_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}
pub fn js_slice(text: &str, max: usize) -> &str {
    let mut size = 0;
    for (at, c) in text.char_indices() {
        size += c.len_utf16();
        if size > max {
            return &text[..at];
        }
    }
    text
}
pub fn squash(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}
pub fn iso(ms: i64) -> String {
    jiff::Timestamp::from_millisecond(ms).map(|t| t.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()).unwrap_or_default()
}
pub fn now_iso() -> String {
    iso(now_ms())
}
/// Date ISO, avec ou sans heure, en millisecondes.
pub fn parse_date(text: &str) -> Option<i64> {
    if let Ok(t) = text.parse::<jiff::Timestamp>() {
        return Some(t.as_millisecond());
    }
    if let Ok(t) = text.replace(' ', "T").parse::<jiff::civil::DateTime>() {
        return jiff::tz::TimeZone::UTC.to_timestamp(t).ok().map(|t| t.as_millisecond());
    }
    None
}
pub async fn sleep(ms: u64) {
    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
}
/// Travail lourd ou bloquant, hors des fils de l'interface.
pub async fn heavy<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    match tauri::async_runtime::spawn_blocking(work).await {
        Ok(value) => value,
        Err(error) => panic!("{error}"),
    }
}

/// Comme encodeURIComponent.
pub fn encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
pub fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| text.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn is_janitor(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|h| h == "janitorai.com" || h.ends_with(".janitorai.com"))
}
pub fn is_janitor_url(text: &str) -> bool {
    Url::parse(text).is_ok_and(|u| is_janitor(&u))
}
/// Mon ordinateur ou mon réseau local.
pub fn is_private_host(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if host == "localhost" || host.ends_with(".local") {
        return true;
    }
    match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => ip.is_loopback() || ip.is_private(),
        Ok(std::net::IpAddr::V6(ip)) => ip.is_loopback(),
        Err(_) => false,
    }
}
pub fn is_uuid(text: &str) -> bool {
    text.len() == 36 && text.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}
/// Premier UUID contenu dans un texte.
pub fn find_uuid(text: &str) -> Option<(usize, String)> {
    (0..text.len().saturating_sub(35)).find_map(|i| text.get(i..i + 36).filter(|t| is_uuid(t)).map(|t| (i, t.to_owned())))
}

pub fn extension(name: &str) -> String {
    std::path::Path::new(name).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}
/// Nom sans son extension.
pub fn stem(name: &str) -> &str {
    match name.rsplit_once('.') {
        Some((base, ext)) if !base.is_empty() && !ext.is_empty() && ext.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') => base,
        _ => name,
    }
}
pub fn mime_of(name: &str) -> &'static str {
    match extension(name).as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}
pub const IMAGE_EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];

/// Motif compilé une seule fois.
#[macro_export]
macro_rules! re {
    ($pattern:expr) => {{
        static RE: std::sync::LazyLock<fancy_regex::Regex> = std::sync::LazyLock::new(|| fancy_regex::Regex::new($pattern).expect("pattern"));
        &*RE
    }};
}
pub fn is_match(re: &fancy_regex::Regex, text: &str) -> bool {
    re.is_match(text).unwrap_or(false)
}
pub fn count(re: &fancy_regex::Regex, text: &str) -> usize {
    re.find_iter(text).filter(Result::is_ok).count()
}
/// Remplace chaque occurrence par ce que rend la fonction : jamais de « $1 » interprété dans un texte.
pub fn replace_all(re: &fancy_regex::Regex, text: &str, mut with: impl FnMut(&fancy_regex::Captures<str>) -> String) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for c in re.captures_iter(text).filter_map(Result::ok) {
        let m = c.get(0).expect("whole match");
        out.push_str(&text[last..m.start()]);
        out.push_str(&with(&c));
        last = m.end();
    }
    out.push_str(&text[last..]);
    out
}
