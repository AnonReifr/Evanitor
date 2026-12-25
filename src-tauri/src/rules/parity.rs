//! Mêmes entrées, mêmes résultats que l'interface. Les cas viennent de `tests/shared.test.ts`.
use serde_json::{Value, json};

use super::*;
use crate::util::Js;

/// 1 et 1.0 sont le même nombre ; un champ absent et un champ nul aussi.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(a, b)| same(a, b)),
        (Value::Object(x), Value::Object(y)) => x.iter().all(|(k, v)| same(v, y.get(k).unwrap_or(&Value::Null))) && y.iter().all(|(k, v)| x.contains_key(k) || v.is_null()),
        _ => a == b,
    }
}
fn or_error<T: Into<Value>, E: std::fmt::Display>(r: Result<T, E>) -> Value {
    r.map_or_else(|e| json!({ "error": e.to_string() }), Into::into)
}
fn state(s: chat::ReplyState) -> Value {
    json!({ "text": s.text, "thinking": s.thinking, "finish": s.finish, "error": s.error })
}

fn run(name: &str, a: &[Value]) -> Option<Value> {
    let issues = |list: Vec<lint::Issue>| Value::Array(list.iter().map(lint::Issue::value).collect());
    let pairs = |v: &Value| -> Vec<(String, String)> { v.object().into_iter().map(|(k, v)| (k, v.text())).collect() };
    Some(match name {
        "mergeText" => json!(crate::team::merge::merge_text(a[0].str(), a[1].str(), a[2].str())),
        "merge3" => crate::team::merge::merge3(&a[0], &a[1], &a[2]),
        "lintAges" => issues(lint::lint_ages(a[0].str())),
        "countTokens" => json!(bio::count_tokens(a[0].str())),
        "lintFirstMessage" => issues(lint::lint_first_message(a[0].str())),
        "composePersonality" => json!(sheet::compose_personality(&a[0])),
        "pasteSheet" => json!(sheet::paste_sheet(&a[0], a[1].items(), a[2].str())),
        "buildBio" => json!(bio::build_bio(&a[0], &a[2], &bio::Context { messages: a[3].items(), images: a[4].items(), links: &a[5], local: a[1].is_true() })),
        "scenarioTeaser" => json!(bio::scenario_teaser(a[0].str(), a[1].as_u64()? as usize)),
        "ruleProblem" => json!(script::rule_problem(&a[0])),
        "generateScript" => json!(script::generate_script(&a[0])),
        "lorebookProblem" => lorebook::lorebook_problem(&a[0]).map_or(Value::Null, |(field, message)| json!({ "field": field, "message": message })),
        "prepareWorkflow" => or_error(images::prepare_workflow(a[0].str(), &a[1])),
        "workflowInfo" => images::workflow_info(a[0].str()),
        "autoMappings" => json!(endpoints::auto_mappings(a[0].items())),
        "suggestEndpoints" => json!(endpoints::suggest_endpoints(a[0].items())),
        "extract" => json!(endpoints::extract(&a[0], &a[1])),
        "readPath" => json!(endpoints::read_path(&a[0], a.get(1)?.str(), &a[0])),
        "fillUrl" | "fillBody" => {
            let params = pairs(&a[1]);
            let params: Vec<(&str, &str)> = params.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
            if name == "fillUrl" { or_error(endpoints::fill_url(a[0].str(), &params)) } else { json!(endpoints::fill_body(a[0].str(), &params)) }
        }
        "janitorImage" => json!(endpoints::janitor_image(&a[0], a[1] == "bot")),
        "cleanTag" => json!(endpoints::clean_tag(a[0].str())),
        "analyticsValues" => endpoints::analytics_values(&a[0]),
        "customOf" => endpoints::custom_of(&a[0]),
        "generateBody" => {
            let g = &a[0];
            or_error(chat::generate_body(&chat::Generate { mode: g["mode"].str(), chat: &g["chat"], messages: g["messages"].items(), profile: &g["profile"], personas: g["personas"].items(), persona_id: g["personaId"].as_str(), config: &g["config"] }))
        }
        "mergeSides" => json!(chat::merge_sides(a[0].items())),
        "trimHistory" => json!(chat::trim_history(a[0].items(), a[1].as_u64()? as usize)),
        "activeModel" => json!(chat::active_model(&a[0])),
        "historyLimit" => json!(chat::history_limit(&a[0], a[1].is_true())),
        "withModel" => chat::with_model(&a[0], a[1].as_str()),
        "ReplyReader" => {
            let mut reader = chat::ReplyReader::new(false);
            let seen: Vec<Value> = a[0].items().iter().map(|c| { reader.push(c.str()); state(reader.state()) }).collect();
            reader.end();
            json!({ "seen": seen, "state": state(reader.state()) })
        }
        _ => return None,
    })
}

#[test]
fn same_results_as_the_interface() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("parity.json")).unwrap();
    let mut wrong = Vec::new();
    for case in &cases {
        let (name, args) = (case["fn"].str(), case["args"].items());
        let expected = &case["out"];
        let got = match name {
            // Le moteur ne garde que les contrôles dont il se sert.
            "validateBio" => {
                let ours: Vec<Value> = lint::validate_bio(args[0].str()).iter().map(|i| json!(i.code)).collect();
                let theirs: Vec<Value> = expected.items().iter().map(|i| i["code"].clone()).filter(|c| ["backtick", "template", "private-image"].contains(&c.str())).collect();
                if ours != theirs {
                    wrong.push(format!("validateBio {args:?}\n  {ours:?}\n  {theirs:?}"));
                }
                continue;
            }
            _ => run(name, args).unwrap_or(Value::Null),
        };
        if !same(&got, expected) {
            wrong.push(format!("{name}({})\n  moteur    {got}\n  interface {expected}", json!(args).to_string().chars().take(300).collect::<String>()));
        }
    }
    assert!(wrong.is_empty(), "{} écarts\n{}", wrong.len(), wrong.join("\n\n"));
}
