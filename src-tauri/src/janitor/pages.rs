//! Lecture et pré-remplissage dans les vraies pages. Le bouton Create / Update n'est jamais cliqué par l'app.
use std::sync::LazyLock;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::Url;
use tokio::sync::watch;

use super::traffic::SAVES;
use super::window;
use crate::error::{AppError, Res, app, fail};
use crate::settings;
use crate::util::{Js, encode, find_uuid, is_janitor_url, sleep, to_list};

pub async fn read_media_page() -> Res<Vec<Value>> {
    let Some(win) = window::existing().filter(|w| is_janitor_url(&window::url_of(w))) else { return fail("Open your folder in the Janitor window first.") };
    let found = window::run(&win, "return [...document.querySelectorAll('img')].filter((i) => i.src.includes('/media-approved/')).map((i) => ({ url: i.src, name: i.alt }))", &Value::Null).await?;
    let mut out: Vec<Value> = Vec::new();
    for m in found.items().iter().filter(|m| is_janitor_url(m["url"].str())) {
        if !out.iter().any(|x| x["url"] == m["url"]) {
            out.push(m.clone());
        }
    }
    if out.is_empty() { fail("No approved image on the open page. Open the folder and scroll to load everything.") } else { Ok(out) }
}

pub struct Form {
    pub ready: bool,
    /// Ce que je dois mettre moi-même sur la page.
    pub missing: Vec<String>,
}

/// Le site garde un brouillon de chaque fiche dans son stockage local et le rouvre tout seul.
/// On l'écrit juste avant que la page démarre : le formulaire s'affiche alors déjà rempli.
async fn load_with_draft(win: &window::Page, url: &str, key: &str, draft: &Value) -> Res<()> {
    let path = Url::parse(url).map(|u| u.path().trim_end_matches('/').to_owned()).unwrap_or_default();
    let source = format!("(() => {{
        const a = {}
        if (window.top !== window || location.origin !== 'https://janitorai.com' || location.pathname.replace(/\\/+$/, '') !== a.path) return
        let all = {{}}
        try {{ all = JSON.parse(localStorage.getItem('stores') || '{{}}') || {{}} }} catch {{}}
        const store = all['characters-draft'] || {{}}
        all['characters-draft'] = {{ ...store, characters: {{ ...store.characters, [a.key]: a.draft }} }}
        localStorage.setItem('stores', JSON.stringify(all))
    }})()", json!({ "path": path, "key": key, "draft": draft }));
    window::load_with_script(win, url, source).await
}

/// Contrôle le formulaire affiché, complète ce qui manque, et dit ce que je dois vérifier.
async fn complete_form(win: &window::Page, key: &str, draft: &Value) -> Form {
    for attempt in 0..50 {
        sleep(500).await;
        if !is_janitor_url(&window::url_of(win)) {
            break;
        }
        let left = window::run(win, r#"
            const d = a.draft
            const find = (name) => document.querySelector(`input[name="${name}"], textarea[name="${name}"]`)
            const same = (x, y) => x.replace(/\r\n/g, '\n').trim() === y.replace(/\r\n/g, '\n').trim()
            if (!find('name')) return null
            // La fiche en ligne peut s'afficher un instant avant le brouillon.
            if (!a.settle && !same(find('name').value, d.name)) return null
            const wanted = [['Title', 'name', d.name], ['Chat name', 'chat_name', d.chat_name], ['Personality', 'personality', d.personality], ['Scenario', 'scenario', d.scenario],
                ['Example dialogs', 'example_dialogs', d.example_dialogs], ...d.first_messages.map((m, i) => [`Initial message ${i + 1}`, `first_messages.${i}`, m])]
            const left = []
            for (const [label, name, value] of wanted) {
                const control = find(name)
                if (!control) {
                    if (value) left.push(label)
                    continue
                }
                if (same(control.value, value)) continue
                const proto = control instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
                Object.getOwnPropertyDescriptor(proto, 'value').set.call(control, value)
                control.dispatchEvent(new Event('input', { bubbles: true }))
                control.dispatchEvent(new Event('change', { bubbles: true }))
            }
            // Bio, tags et image ne se remplissent que par le brouillon : sans lui, c'est à moi de les mettre.
            let drafted = false
            try {
                drafted = Boolean(JSON.parse(localStorage.getItem('stores') ?? '{}')['characters-draft']?.characters?.[a.key])
            } catch {}
            if (!drafted) left.push('Bio', 'Tags', 'Bot image')
            // Le site rouvre toujours un brouillon en Limitless : on recoche la bonne case.
            const rating = document.getElementById(d.is_nsfw ? 'is_nsfw-limitless' : 'is_nsfw-limited')
            if (!rating) left.push('Content rating')
            else if (!rating.checked) rating.click()
            return left"#, &json!({ "draft": draft, "key": key, "settle": attempt > 12 })).await.unwrap_or(Value::Null);
        if left.is_array() {
            let mut missing = to_list(&left);
            if !draft["avatar"].truthy() && !missing.iter().any(|m| m == "Bot image") {
                missing.push("Bot image".into());
            }
            return Form { ready: true, missing };
        }
    }
    Form { ready: false, missing: vec![] }
}

/// Numéro du dernier formulaire ouvert : l'attente d'un formulaire plus ancien s'arrête.
static LATEST: LazyLock<watch::Sender<u64>> = LazyLock::new(|| watch::channel(0).0);

/// Remplit la page Create ou Update de Janitor sans la montrer, puis n'en montre qu'une petite fenêtre avec son bouton.
/// S'il reste quelque chose à faire sur la page, elle s'ouvre en grand. id None = nouveau bot.
pub async fn open_form(id: Option<&str>, draft: &Value) -> Res<Form> {
    LATEST.send_modify(|n| *n += 1);
    let url = match id {
        Some(id) => settings::page("edit").replace("{param}", &encode(id)),
        None => settings::page("create"),
    };
    if !is_janitor_url(&url) {
        return fail("This address isn’t on janitorai.com. Fix it in Settings.");
    }
    let win = window::window().await?;
    let key = id.unwrap_or("new-character");
    load_with_draft(&win, &url, key, draft).await?;
    let form = complete_form(&win, key, draft).await;
    // Amène le vrai bouton à l'écran et le sélectionne : la touche Entrée ou un clic de ma part suffit. L'app ne le presse pas.
    let focused = form.ready && form.missing.is_empty() && window::run(&win, r"
        const button = [...document.querySelectorAll('button')].findLast((b) => /^(create|update|save)( character)?$/i.test(b.textContent?.trim() ?? ''))
        button?.scrollIntoView({ block: 'center' })
        button?.focus({ focusVisible: true })
        return button !== undefined && document.activeElement === button", &Value::Null).await.is_ok_and(|v| v == true);
    if focused { window::show_small().await? } else { window::show().await? }
    Ok(form)
}

fn stopped(message: impl Into<String>) -> AppError {
    AppError::new(message, "STOPPED")
}
/// Attend que je clique sur Create ou Update dans la fenêtre Janitor et que Janitor accepte.
/// Pour une création, rend l'UUID si la page du nouveau bot s'ouvre ; sinon None.
pub async fn wait_for_save(id: Option<&str>) -> Res<Option<String>> {
    let win = window::existing().ok_or_else(|| app("The Janitor window was closed."))?;
    let button = if id.is_some() { "Update Character" } else { "Create Character" };
    let mut saves = SAVES.subscribe();
    let mut latest = LATEST.subscribe();
    latest.mark_unchanged();
    let wanted = id.map(str::to_lowercase);
    let saved = async {
        loop {
            if saves.recv().await.is_ok_and(|s| s.id == wanted) {
                return;
            }
        }
    };
    tokio::select! {
        () = saved => {}
        () = window::HIDDEN.notified() => return Err(stopped(format!("The Janitor window was closed before “{button}”."))),
        _ = latest.changed() => return Err(stopped("Replaced by a newer save.")),
        () = tokio::time::sleep(Duration::from_secs(1800)) => return Err(stopped(format!("“{button}” wasn’t clicked within 30 minutes."))),
    }
    let mut made = id.map(str::to_owned);
    if id.is_none() {
        // Le site ouvre la page du bot qu'il vient de créer.
        for _ in 0..32 {
            let url = window::url_of(&win);
            made = Url::parse(&url).ok().filter(|_| is_janitor_url(&url)).and_then(|u| find_uuid(u.path().strip_prefix("/characters/")?).filter(|f| f.0 == 0)).map(|f| f.1.to_lowercase());
            if made.is_some() {
                break;
            }
            sleep(250).await;
        }
    }
    window::hide_small();
    Ok(made)
}
