//! La fiche : personality composée à partir des sections, et version à coller dans Janitor.
use serde_json::Value;

use super::SHARED;
use crate::util::Js;

const ADULT_LINE: &str = "All characters are 18+";
pub const MAX_TAGS: usize = 10;

fn with_adult_line(text: &str) -> String {
    let body = text.trim_end();
    let last = body.rsplit('\n').next().unwrap_or("").trim();
    if last.strip_suffix('.').unwrap_or(last) == ADULT_LINE { body.to_owned() } else { format!("{body}\n\n{ADULT_LINE}") }
}

pub fn compose_personality(bot: &Value) -> String {
    if let Some(raw) = bot["personalityRaw"].as_str() {
        return if raw.trim().is_empty() { String::new() } else { with_adult_line(raw) };
    }
    let name = bot["chatName"].opt_text().unwrap_or_else(|| "Name".into()).replace(['<', '>'], "");
    let mut groups = Vec::new();
    for group in ["name", "STORY", "SEX AND INTIMACY", "NPCs", "Systemnotes"] {
        let parts: Vec<String> = SHARED["sectionKeys"].items().iter().map(Js::str).filter_map(|key| {
            let spec = &SHARED["sections"][key];
            let body = bot["sections"][key].str().trim();
            (spec["group"] == group && !body.is_empty()).then(|| match spec["heading"].str() {
                "" => body.to_owned(),
                heading => format!("{heading}:\n{body}"),
            })
        }).collect();
        if !parts.is_empty() {
            let tag = if group == "name" { name.trim() } else { group };
            groups.push(format!("<{tag}>\n{}\n</{tag}>", parts.join("\n\n")));
        }
    }
    with_adult_line(&groups.join("\n\n"))
}

/// Fiche à coller, dans l'ordre du formulaire Janitor.
pub fn paste_sheet(bot: &Value, messages: &[Value], bio: &str) -> String {
    let block = |name: &str, value: &str| {
        let value = value.trim();
        format!("=== {name} ===\n{}\n", if value.is_empty() { "(empty)" } else { value })
    };
    let on = |key: &str| if bot[key].is_true() { "on" } else { "off" };
    let list = |key: &str| crate::util::to_list(&bot[key]).join(", ");
    let selected = messages.iter().find(|m| m["isSelected"].is_true());
    let mut out = vec![
        block("CHARACTER NAME", bot["title"].str()),
        block("CHARACTER CHAT NAME", bot["chatName"].str()),
        block("CHARACTER BIO", bio),
        block("CONTENT RATING", if bot["nsfw"].is_true() { "Limitless (NSFW)" } else { "Limited (SFW)" }),
        block("TAGS", &list("tags")),
        block("CUSTOM TAGS", &list("customTags")),
        block("PERSONALITY", &compose_personality(bot)),
        block("SCENARIO", bot["scenario"].str()),
        block("INITIAL MESSAGE", selected.map_or("", |m| m["content"].str())),
        block("EXAMPLE DIALOGS", bot["exampleDialogs"].str()),
        block("SETTINGS", &format!("Show definition: {}\nProxy: {}\nVisibility: {}", on("showDefinition"), on("allowProxy"), bot["visibility"].str())),
    ];
    for m in messages.iter().filter(|m| !m["isSelected"].is_true()) {
        out.push(block(&format!("INITIAL MESSAGE, NEXT: {}", m["cardTitle"].opt_text().unwrap_or_else(|| "untitled".into())), m["content"].str()));
    }
    out.join("\n")
}
