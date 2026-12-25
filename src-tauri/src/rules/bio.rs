//! La bio : blocs rendus avec un des thèmes, et script pour la console.
use serde_json::Value;

use super::{SHARED, sheet};
use crate::re;
use crate::util::{Js, is_match, js_len, js_slice, replace_all, squash};

pub struct Context<'a> {
    pub messages: &'a [Value],
    pub images: &'a [Value],
    pub links: &'a Value,
}
impl Context<'_> {
    fn slot(&self, slot: &str) -> Vec<&Value> {
        let mut list: Vec<&Value> = self.images.iter().filter(|i| i["slot"] == slot && slot != "perso" && !i["isPrivate"].is_true() && i["qcStatus"] != "rejected").collect();
        list.sort_by_key(|i| (!i["chosen"].is_true(), i["position"].as_i64().unwrap_or(0)));
        list
    }
    fn image(&self, slot: &str, position: usize) -> Option<String> {
        self.slot(slot).get(position).and_then(|i| i["mediaUrl"].opt_text())
    }
}

pub fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
        // Interdits dans le script de console : remplacés par des entités.
        .replace('`', "&#96;").replace("${", "&#36;{")
}
fn safe_url(url: &str) -> String {
    if is_match(re!(r"(?i)^(https?:|jcs:)"), url) { escape_html(url) } else { String::new() }
}
fn inline(text: &str) -> String {
    let strong = replace_all(re!(r"\*\*([^*]+)\*\*"), &escape_html(text), |c| format!("<strong>{}</strong>", &c[1]));
    replace_all(re!(r"\*([^*]+)\*"), &strong, |c| format!("<em>{}</em>", &c[1]))
}
fn paragraphs(text: &str) -> String {
    re!(r"\n\s*\n").split(text.trim()).filter_map(Result::ok).filter(|p| !p.trim().is_empty())
        .map(|p| format!("<p style=\"margin:10px 0\">{}</p>", inline(p.trim()).replace('\n', "<br>"))).collect()
}
/// Accroche courte d'un scénario : début du message, coupé sur une phrase.
pub fn scenario_teaser(content: &str, max: usize) -> String {
    // Janitor ne remplace pas les macros dans une bio : le visiteur lirait « {{user}} » tel quel.
    let yours = replace_all(re!(r"(?i)\{\{user\}\}['’]s"), content, |_| "your".into());
    let text = squash(&replace_all(re!(r"(?i)\{\{user\}\}"), &yours, |_| "you".into()));
    if js_len(&text) <= max {
        return text;
    }
    let cut = js_slice(&text, max);
    let stop = [". ", "! ", "? "].iter().filter_map(|s| cut.rfind(s)).max();
    let mut teaser = match stop {
        Some(at) if js_len(&cut[..at]) > max / 2 => cut[..=at].to_owned(),
        _ => format!("{}…", replace_all(re!(r"\s+\S*$"), cut, |_| String::new())),
    };
    if teaser.matches('*').count() % 2 == 1 {
        teaser.push('*');
    }
    teaser
}

struct Theme {
    parts: &'static Value,
    accent: String,
}
impl Theme {
    fn fill(&self, template: &Value, values: &[(&str, &str)]) -> String {
        // Un seul passage : un texte qui contiendrait lui-même « {{title}} » reste tel quel.
        let colored = template.str().replace("abcdef", &self.accent);
        replace_all(re!(r"\{\{(\w+)\}\}"), &colored, |c| values.iter().find(|(k, _)| *k == &c[1]).map_or_else(|| c[0].to_owned(), |(_, v)| (*v).to_owned()))
    }
    fn part(&self, name: &str, values: &[(&str, &str)]) -> String {
        self.fill(&self.parts[name], values)
    }
    fn heading(&self, title: &Value) -> String {
        if title.str().trim().is_empty() { String::new() } else { self.part("heading", &[("title", &inline(title.str()))]) }
    }
    fn body(&self, html: &str) -> String {
        self.part("body", &[("html", html)])
    }
    fn picture(&self, src: &str, wide: bool) -> String {
        self.fill(&self.parts["picture"][usize::from(wide)], &[("image", src)])
    }
}

fn render(block: &Value, t: &Theme, ctx: &Context, bot: &Value) -> String {
    let image = |slot: &str, position: usize| ctx.image(slot, position).map_or_else(String::new, |u| safe_url(&u));
    let body = block["body"].str();
    let filled = !body.trim().is_empty();
    let text = || if filled { t.body(&paragraphs(body)) } else { String::new() };
    match block["type"].str() {
        "about" => {
            let src = image("about", 0);
            // Un titre sans rien dessous donnerait une section vide sur la page publique.
            if src.is_empty() && !filled {
                return String::new();
            }
            t.heading(&block["title"]) + &if src.is_empty() { String::new() } else { t.picture(&src, true) } + &text()
        }
        "text" if filled => t.heading(&block["title"]) + &text(),
        "quote" if filled => t.part("quote", &[("html", &inline(body).replace('\n', "<br>"))]),
        "divider" => t.part("divider", &[]),
        "html" => block["html"].str().to_owned(),
        "scenarios" => {
            let mut sorted: Vec<&Value> = ctx.messages.iter().collect();
            sorted.sort_by_key(|m| m["position"].as_i64().unwrap_or(0));
            let mut index = 0;
            let mut cards = String::new();
            for m in sorted {
                let custom = m["isCustom"].is_true();
                let position = if custom { 0 } else { index += 1; index - 1 };
                if m["content"].str().trim().is_empty() && m["cardTitle"].str().trim().is_empty() {
                    continue;
                }
                let src = image(if custom { "custom" } else { "scenario" }, position);
                let title = m["cardTitle"].opt_text().unwrap_or_else(|| if custom { "Your own story".into() } else { format!("Scenario {}", position + 1) });
                cards += &t.fill(&t.parts["card"][usize::from(!src.is_empty())], &[("image", &src), ("title", &inline(&title)), ("html", &paragraphs(&scenario_teaser(m["content"].str(), 260)))]);
            }
            if cards.is_empty() { cards } else { t.heading(&block["title"]) + &cards }
        }
        "gallery" => {
            let urls: Vec<String> = (0..ctx.slot("gallery").len()).map(|i| image("gallery", i)).filter(|u| !u.is_empty()).collect();
            if urls.is_empty() {
                return String::new();
            }
            t.heading(&block["title"]) + &if block["columns"] == 1 {
                urls.iter().map(|u| t.picture(u, true)).collect::<String>()
            } else {
                format!("<div style=\"display:flex;flex-wrap:wrap\">{}</div>", urls.iter().map(|u| format!("<div style=\"flex:1 1 45%;min-width:140px\">{}</div>", t.picture(u, false))).collect::<String>())
            }
        }
        "info" => {
            let selected = ctx.messages.iter().find(|m| m["isSelected"].is_true());
            let first = selected.map_or("", |m| m["content"].str());
            let permanent = count_tokens(&sheet::compose_personality(bot)) + count_tokens(bot["scenario"].str());
            let preview = if selected.is_some() { paragraphs(&scenario_teaser(first, 420)) } else { String::new() };
            t.heading(&block["title"]) + &t.body(&format!("<p style=\"margin:10px 0\">{permanent} permanent tokens, {} in the first message.</p>{preview}", count_tokens(first)))
        }
        "discord" => {
            let links: String = ctx.links.items().iter().filter(|l| !safe_url(l["url"].str()).is_empty()).map(|l| {
                let src = safe_url(l["image"].str());
                t.fill(&t.parts["button"][usize::from(!src.is_empty())], &[("href", &safe_url(l["url"].str())), ("image", &src), ("label", &inline(l["label"].str()))])
            }).collect();
            if links.is_empty() && !filled { String::new() } else { t.heading(&block["title"]) + &text() + &links }
        }
        _ => String::new(),
    }
}

/// Images que la bio attend et qui n'ont pas d'adresse : elle s'en passe, mais je dois le savoir.
pub fn missing_images(doc: &Value, ctx: &Context) -> Vec<String> {
    let mut out = Vec::new();
    if doc["manualHtml"].is_string() {
        return out;
    }
    let mut need = |slot: &str, position: usize, label: String| if ctx.image(slot, position).is_none() { out.push(label) };
    need("top", 0, "Top image".into());
    for block in doc["blocks"].items() {
        match block["type"].str() {
            "about" => need("about", 0, "About image".into()),
            "gallery" => match ctx.slot("gallery").len() {
                0 => need("gallery", 0, "Gallery (no image)".into()),
                total => (0..total).for_each(|i| need("gallery", i, format!("Gallery image {}", i + 1))),
            },
            "scenarios" => {
                let filled = |m: &&Value| !m["content"].str().trim().is_empty() || !m["cardTitle"].str().trim().is_empty();
                let (custom, normal): (Vec<&Value>, Vec<&Value>) = ctx.messages.iter().partition(|m| m["isCustom"].is_true());
                for (i, _) in normal.iter().enumerate().filter(|(_, m)| filled(m)) {
                    need("scenario", i, format!("Scenario card {}", i + 1));
                }
                if custom.iter().any(filled) {
                    need("custom", 0, "Custom card".into());
                }
            }
            _ => {}
        }
    }
    out
}

/// Numéro par lequel la bio cite une image du bot pas encore en ligne.
pub fn image_ref(image: &Value) -> String {
    format!("jcs:{}", image["id"].str())
}
/// La bio telle qu'elle part : chaque numéro devient l'adresse en ligne, et une image sans adresse n'y est pas.
pub fn final_bio(html: &str, images: &[Value]) -> String {
    let url = |id: &str| images.iter().find(|i| i["id"] == id && !i["isPrivate"].is_true() && i["slot"] != "perso").and_then(|i| i["mediaUrl"].opt_text()).map(|u| escape_html(&u));
    let kept = replace_all(re!(r"(?i)<img\b[^>]*\bjcs:([0-9a-f-]{36})[^>]*>"), html, |c| if url(&c[1]).is_some() { c[0].to_owned() } else { String::new() });
    replace_all(re!(r"jcs:([0-9a-f-]{36})"), &kept, |c| url(&c[1]).unwrap_or_default())
}

/// Même découpage que l'interface (cl100k).
pub fn count_tokens(text: &str) -> usize {
    static BPE: std::sync::LazyLock<tiktoken_rs::CoreBPE> = std::sync::LazyLock::new(|| tiktoken_rs::cl100k_base().expect("cl100k"));
    if text.is_empty() { 0 } else { BPE.encode_ordinary(text).len() }
}

pub fn build_bio(doc: &Value, bot: &Value, ctx: &Context) -> String {
    if let Some(manual) = doc["manualHtml"].as_str() {
        return manual.to_owned();
    }
    let themes = SHARED["themes"].items();
    let parts = themes.iter().find(|t| t["id"] == doc["theme"]).unwrap_or(&themes[0]);
    let own = doc["accent"].as_str().filter(|a| a.len() == 7 && a.starts_with('#') && a[1..].bytes().all(|b| b.is_ascii_hexdigit()));
    let theme = Theme { parts, accent: own.unwrap_or(parts["accent"].str())[1..].to_owned() };
    let body: Vec<String> = doc["blocks"].items().iter().map(|b| render(b, &theme, ctx, bot)).filter(|b| !b.is_empty()).collect();
    let top = ctx.image("top", 0).map_or_else(String::new, |u| safe_url(&u));
    format!("<p><img src=\"{top}\"></p>\n{}", theme.part("wrap", &[("html", &(theme.part("opener", &[]) + &body.join("\n")))]))
}
