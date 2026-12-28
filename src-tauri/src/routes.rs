//! Une seule porte entre l'interface et Rust : un espace, une méthode, des arguments, comme dans src/shared/ipc.ts.
use std::path::PathBuf;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::Serialize;
use serde_json::{Map, Value, json};
use tauri::Url;
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;

use crate::core::{app, changed, data_dir};
use crate::error::{Res, app as fault, fail};
use crate::janitor::{auth, browse, chats, client, embed, ops, pages, protocol, setup, window};
use crate::rules::SHARED;
use crate::rules::bio::count_tokens;
use crate::studio::online::{self, Site};
use crate::studio::{catalog, flow, gallery, meta, queue, signin, tensor};
use crate::util::{IMAGE_EXTENSIONS, Js, extension, heavy, merge, now_iso, stem, to_list};
use crate::{backup, comfy, craft, exports, files, invite, lorebooks, picture, prefs, secrets, settings, store, team, update, writes};
#[cfg(desktop)]
use crate::discord;

struct Args(Vec<Value>);
impl Args {
    fn v(&self, i: usize) -> &Value {
        self.0.get(i).unwrap_or(&Value::Null)
    }
    fn s(&self, i: usize) -> &str {
        self.v(i).str()
    }
    fn n(&self, i: usize) -> i64 {
        self.v(i).as_i64().unwrap_or(0)
    }
    fn on(&self, i: usize) -> bool {
        self.v(i).is_true()
    }
}
fn give(value: impl Serialize) -> Res<Value> {
    Ok(serde_json::to_value(value)?)
}
const NONE: Res<Value> = Ok(Value::Null);

fn read_settings((settings, unknown): (Value, Vec<String>)) -> Value {
    json!({ "settings": settings, "unknown": unknown })
}
/// Les réglages écrits dans un PNG de ComfyUI.
fn read_picture(bytes: Vec<u8>) -> Res<Value> {
    let found = meta::chunks(&bytes[..]).and_then(|(w, h, texts)| {
        let (mut settings, unknown) = meta::from_chunks(&texts)?;
        if settings["width"].is_null() {
            settings = merge(settings, json!({ "width": w, "height": h }));
        }
        Some((settings, unknown))
    });
    found.map(read_settings).ok_or_else(|| fault("This image carries no generation settings."))
}

pub async fn route(ns: &str, method: &str, args: Vec<Value>) -> Res<Value> {
    let a = Args(args);
    match (ns, method) {
        ("app", "info") => give(json!({
            "version": env!("CARGO_PKG_VERSION"), "engine": tauri::webview_version().unwrap_or_default(), "userData": data_dir(), "platform": std::env::consts::OS, "compatibility": prefs::compatibility()
        })),
        ("app", "tokens") => {
            let texts = to_list(a.v(0));
            give(heavy(move || texts.iter().map(|t| count_tokens(t)).collect::<Vec<_>>()).await)
        }
        ("app", "openStorage") => {
            let root = store::bots_root();
            let dir = match a.v(0).as_str() {
                Some(id) => root.join(store::get_bot(id)?["folder"].str()),
                None => root,
            };
            std::fs::create_dir_all(&dir)?;
            app().opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|_| fault("Can’t open the folder in your file manager."))?;
            NONE
        }
        ("app", "openExternal") => open_external(a.s(0)).and(NONE),
        ("app", "compatibility") => prefs::set_compatibility(app(), a.on(0)).and(NONE),
        ("app", "look") => {
            prefs::set_look(app(), a.s(0))?;
            // Sur le téléphone, cette couleur se voit derrière les barres du système.
            #[cfg(mobile)]
            crate::phone::call("look", json!({ "bg": a.s(0) })).await?;
            NONE
        }

        ("app", "copy") => app().clipboard().write_text(a.s(0)).map_err(|_| fault("The clipboard refused the text.")).and(NONE),

        ("auth", "state") => Ok(auth::refresh().await),
        ("auth", "openLogin") => window::open_page("login", "").await.and(NONE),
        ("auth", "logout") => {
            chats::forget_account();
            auth::logout().await.and(NONE)
        }
        ("auth", "resume") => {
            client::unblock();
            auth::refresh().await;
            NONE
        }
        ("auth", "credentialStatus") => Ok(secrets::credential_status().await),
        ("auth", "saveCredentials") => secrets::save_credentials(a.s(0), a.s(1)).await,
        ("auth", "forgetCredentials") => secrets::forget_credentials().await,

        ("janitor", "openPage") => window::open_page(a.s(0), a.s(1)).await.and(NONE),
        ("janitor", "queue") => Ok(client::items()),
        ("janitor", "cancelQueue") => {
            client::cancel();
            NONE
        }
        ("janitor", "readMediaPage") => give(pages::read_media_page().await?),

        ("chats", "partners") => chats::partners(a.n(0), a.s(1)).await,
        ("chats", "with") => give(chats::with_character(a.s(0)).await?),
        ("chats", "open") => chats::open(a.s(0), a.v(1) != false).await,
        ("chats", "create") => give(chats::create(a.s(0), a.v(1).as_str()).await?),
        ("chats", "remove") => chats::delete(a.s(0)).await.and(NONE),
        ("chats", "memory") => chats::save_memory(a.s(0), a.s(1), a.v(2).as_i64()).await,
        ("chats", "summarize") => chats::summarize(a.s(0), &chats::Options::of(a.v(1))).await,
        ("chats", "models") => chats::models().await,
        ("chats", "configure") => chats::configure(a.v(0)).await,
        ("chats", "prompts") => give(chats::prompts().await?),
        ("chats", "choosePrompt") => chats::choose_prompt(a.s(0), a.v(1).as_str()).await,
        ("chats", "savePrompt") => chats::save_prompt(a.s(0), a.v(1)["id"].as_str(), a.v(1)["name"].str(), a.v(1)["content"].str()).await,
        ("chats", "pickBackground") => match exports::ask_files("Background of your chats", "Images", &IMAGE_EXTENSIONS, false).await.pop() {
            Some(path) => chats::set_background(writes::read_pick(path).await?).await,
            None => NONE,
        },
        ("chats", "send") => chats::send(a.s(0), a.s(1), &chats::Options::of(a.v(2))).await,
        ("chats", "reply") => chats::reply(a.s(0), a.s(1), &chats::Options::of(a.v(2))).await,
        ("chats", "stop") => {
            chats::stop(a.s(0));
            NONE
        }
        ("chats", "pick") => chats::pick_variant(a.s(0), a.n(1)).await,
        ("chats", "greeting") => chats::pick_greeting(a.s(0), a.s(1)).await,
        ("chats", "edit") => chats::edit(a.s(0), a.n(1), a.s(2)).await,
        ("chats", "removeMessages") => chats::delete_messages(a.s(0), &a.v(1).items().iter().filter_map(Value::as_i64).collect::<Vec<_>>()).await,

        ("browse", "bots") => browse::list_bots(a.v(0)).await,
        ("browse", "bot") => browse::read_bot(a.s(0)).await,
        ("browse", "favorite") => browse::set_favorite(a.s(0), a.on(1)).await.and(NONE),
        ("browse", "following") => give(browse::following().await?),
        ("browse", "follow") => browse::set_follow(a.s(0), a.on(1)).await.and(NONE),
        ("browse", "creator") => browse::read_creator(a.s(0)).await,
        ("browse", "framePage") => give(files::frame_page(a.s(0).to_owned())),
        ("browse", "creators") => browse::search_creators(a.s(0), a.n(1)).await,
        ("browse", "reviews") => browse::reviews(a.s(0), a.s(1), a.n(2)).await,
        ("browse", "replies") => give(browse::replies(a.s(0)).await?),
        ("browse", "postReview") => browse::post_review(a.s(0), a.s(1), a.on(2)).await.and(NONE),
        ("browse", "postReply") => browse::post_reply(a.s(0), a.s(1)).await.and(NONE),
        ("browse", "likeReview") => browse::like(a.s(0), a.on(1)).await.and(NONE),
        ("browse", "pinReview") => browse::pin_review(a.s(0), a.on(1)).await.and(NONE),
        ("browse", "removeReview") => browse::delete_review(a.s(0), a.on(1)).await.and(NONE),
        ("browse", "gif") => browse::gif(a.s(0), a.s(1)).await,
        ("browse", "notices") => browse::notices(a.n(0)).await,
        ("browse", "readNotice") => browse::read_notice(a.s(0)).await.and(NONE),

        ("play", "show") => embed::show(a.s(0), a.v(1).clone()).await,
        ("play", "move") => embed::place(a.v(0).clone()).await.and(NONE),
        ("play", "hide") => embed::hide().await.and(NONE),
        ("play", "navigate") => embed::navigate(a.s(0).to_owned()).await,
        ("play", "state") => embed::state().await,

        ("endpoints", "list") => give(ops::list_endpoints()?),
        ("sync", "bots") => ops::sync_bots().await,
        ("sync", "definition") => ops::import_definition(a.s(0)).await.and(NONE),
        ("sync", "stats") => {
            // Le relevé recopie les compteurs de mes bots : ils sont relus juste avant.
            ops::sync_bots().await?;
            give(ops::sync_stats(a.s(0), i64::from(a.on(1))).await?)
        }
        ("sync", "trending") => give(ops::sync_trending().await?),
        ("sync", "tag") => ops::read_tag(a.s(0), a.on(1)).await,
        ("sync", "mediaFolder") => give(ops::read_bot_folder(a.s(0)).await?),
        ("sync", "lorebooks") => give(ops::sync_lorebooks().await?),
        ("sync", "folder") => ops::refresh_folder(a.s(0)).await.and(NONE),
        ("sync", "all") => ops::sync_all(false).await.and(NONE),

        ("setup", "run") => setup::run().await,
        ("setup", "state") => Ok(setup::state()),

        ("lorebooks", "list") => give(store::list_lorebooks()?),
        ("lorebooks", "open") => lorebooks::open(a.s(0)).await,
        ("lorebooks", "fresh") => lorebooks::fresh(a.s(0)).await,
        ("lorebooks", "reload") => lorebooks::reload(a.s(0), a.on(1)).await,
        ("lorebooks", "create") => lorebooks::create(),
        ("lorebooks", "save") => lorebooks::save(a.s(0), a.v(1), a.on(2)).and(NONE),
        ("lorebooks", "settings") => lorebooks::settings(a.s(0), a.v(1)).await,
        ("lorebooks", "characters") => lorebooks::characters(a.s(0), a.v(1)).await.and(NONE),
        ("lorebooks", "order") => give(protocol::script_order(a.s(0)).await?),
        ("lorebooks", "setOrder") => lorebooks::set_order(a.s(0), a.v(1)).await.and(NONE),
        ("lorebooks", "cloning") => lorebooks::cloning(a.s(0)).await,
        ("lorebooks", "setCloning") => lorebooks::set_cloning(a.s(0), a.on(1)).await.and(NONE),
        ("lorebooks", "publish") => lorebooks::publish(a.s(0)).await,
        ("lorebooks", "remove") => lorebooks::remove(a.s(0)).await.and(NONE),
        ("lorebooks", "versions") => give(lorebooks::versions(a.s(0)).await?),
        ("lorebooks", "version") => give(lorebooks::version(a.s(0), a.s(1)).await?),
        ("lorebooks", "pick") => lorebooks::pick(a.s(0)).await,
        ("lorebooks", "export") => give(lorebooks::export(a.s(0))?),
        ("lorebooks", "folders") => give(store::lorebook_folders()?),
        ("lorebooks", "saveFolder") => store::save_lorebook_folder(a.v(0).as_str(), a.s(1)),
        ("lorebooks", "removeFolder") => store::remove_lorebook_folder(a.s(0)).and(NONE),
        ("lorebooks", "place") => store::place_lorebook(a.s(0), a.v(1).as_str()).and(NONE),
        ("lorebooks", "check") => Ok(lorebooks::check(a.s(0))),

        ("personas", "list") => give(protocol::list_personas().await?),
        ("personas", "create") => {
            let made = protocol::create_persona(a.v(0)).await?;
            chats::forget_personas();
            Ok(made)
        }
        ("personas", "update") => {
            protocol::update_persona(a.s(0), a.v(1)).await?;
            chats::forget_personas();
            NONE
        }
        ("personas", "remove") => {
            protocol::delete_persona(a.s(0)).await?;
            chats::forget_personas();
            NONE
        }

        ("media", "list") => give(store::list_media_folders()?),
        ("media", "pick") => writes::remember_pick(ask_images("Images to upload to Janitor").await),
        ("media", "download") => give(exports::media(a.s(0), a.s(1)).await?),
        ("media", "read") => give(BASE64.encode(client::download_image(a.s(0), "Image for a strip").await?)),

        ("write", "prepare") => writes::prepare(a.v(0).clone()).await,
        ("write", "commit") => writes::commit(a.s(0)).await,
        ("write", "cancel") => {
            writes::cancel(a.s(0));
            NONE
        }

        #[cfg(desktop)]
        ("discord", "state") => Ok(discord::state()),
        #[cfg(desktop)]
        ("discord", "doing") => { discord::doing(a.s(0), a.s(1)); NONE }
        #[cfg(mobile)]
        ("discord", "state") => give(json!({ "ready": false, "open": false })),
        #[cfg(mobile)]
        ("discord", "doing") => NONE,

        ("team", "list") => Ok(team::list()),
        ("team", "share") => team::share(a.s(0), a.s(1)).await,
        ("team", "join") => team::join(a.s(0)).await,
        ("team", "stop") => team::stop(a.s(0)).await.and(NONE),
        ("team", "invited") => Ok(invite::take()),
        ("team", "read") => team::read(a.s(0)),
        ("team", "edit") => team::edit(a.s(0), a.v(1), a.v(2), a.v(3)),
        ("team", "at") => { team::at(a.s(0), a.v(1)); NONE }
        ("team", "post") => { team::post(); NONE }

        ("prompts", "list") => give(team::prompts::list()?),
        ("prompts", "mine") => give(team::prompts::mine()?),
        ("prompts", "add") => team::prompts::add(a.s(0), a.v(1)).and(NONE),
        ("prompts", "remove") => team::prompts::remove(a.s(0), a.s(1)).and(NONE),
        ("prompts", "leave") => team::prompts::leave(a.s(0)).await.and(NONE),

        ("bots", "list") => give(store::list_cards(ops::cached_src)?),
        ("bots", "get") => store::get_bot(a.s(0)),
        ("bots", "create") => {
            let bot = store::create_bot(a.s(0).trim(), "local", json!({ "personalityRaw": "" }))?;
            changed(&["bots"]);
            Ok(bot)
        }
        ("bots", "update") => store::update_bot(a.s(0), a.v(1).clone()),
        ("bots", "remove") => remove_bot(a.s(0)).await.and(NONE),
        ("bots", "versions") => give(store::list_versions(a.s(0))?),
        ("bots", "snapshot") => store::snapshot_local(a.s(0), a.s(1)).and(NONE),
        ("bots", "restoreLocal") => {
            store::restore_local(a.s(0))?;
            changed(&["bots", "messages", "versions"]);
            NONE
        }

        ("messages", "list") => give(store::list_messages(a.s(0))?),
        ("messages", "save") => store::save_messages(a.v(0).items()).and(NONE),

        ("images", "list") => give(store::list_images(a.s(0))?),
        ("images", "import") => {
            known_slot(a.s(1))?;
            store::get_bot(a.s(0))?;
            let paths = ask_images("Import images").await;
            if paths.is_empty() { give(0) } else { give(import_files(a.s(0), a.s(1), paths).await?) }
        }
        ("images", "update") => store::update_image(a.s(0), a.v(1)).and(NONE),
        ("images", "remove") => { team::may_remove_image(a.s(0))?; store::remove_image(a.s(0)).and(NONE) }
        ("images", "download") => give(exports::local_image(a.s(0))?),
        ("images", "saveComposed") => {
            let (bot_id, slot) = (a.s(0), a.s(1));
            known_slot(slot)?;
            let bytes = BASE64.decode(a.s(2)).unwrap_or_default();
            if slot == "perso" || !matches!(picture::sniff(&bytes), "image/webp" | "image/png") || bytes.len() > craft::LARGEST {
                return fail("This image can’t be saved.");
            }
            // WebKit ne sait pas toujours écrire du WebP : il rend alors un PNG.
            let bytes = if bytes.starts_with(b"RIFF") { bytes } else { picture::to_webp("strip.png", bytes).await? };
            let folder = store::get_bot(bot_id)?["folder"].text();
            let name = store::free_image_name(&folder, slot, "webp")?;
            std::fs::write(store::image_dir(&folder, false).join(&name), bytes)?;
            let id = store::add_image(bot_id, slot, &name, json!({}))?;
            changed(&["images"]);
            give(id)
        }
        ("images", "matchUrls") => {
            let count = store::match_urls(a.s(0), a.v(1).items())?;
            changed(&["images", "bots"]);
            give(count)
        }

        ("comfy", "ping") => give(comfy::ping().await?),
        ("comfy", "cancel") => {
            comfy::cancel();
            NONE
        }

        ("studio", "flows") => {
            let online = online::SITES.iter().flat_map(|s| s.flows().iter().map(|(id, name, mode)| json!({ "id": id, "name": name, "mode": mode, "mine": false, "engine": s.id() })));
            give(flow::all().iter().map(|f| json!({ "id": f["id"], "name": f["name"], "mode": f["mode"], "mine": f["mine"] == true, "engine": "comfy" })).chain(online).collect::<Vec<_>>())
        }
        ("studio", "catalog") if let Some(site) = Site::of(a.s(0)) => site.catalog(a.s(0)).await,
        ("studio", "catalog") => catalog::read(a.s(0)).await,
        ("studio", "searchOnline") => Site::known(a.s(0))?.search(a.s(1), a.s(2), a.s(3), a.n(4)).await,
        ("studio", "pasteKey") => {
            // Lue ici : la clé ne passe jamais par l'interface.
            let key = app().clipboard().read_text().unwrap_or_default();
            Site::known(a.s(0))?.take_key(&key).await.and(NONE)
        }
        ("studio", "price") if Site::of(a.v(0)["flow"].str()) == Some(Site::Tensor) => tensor::price(a.v(0)).await,
        ("studio", "price") => NONE,
        ("studio", "removeKey") => Site::known(a.s(0))?.drop_key().await.and(NONE),
        ("studio", "signIn") => signin::open(Site::known(a.s(0))?).and(NONE),
        ("studio", "signShow") => signin::show(a.v(0).clone()).await.and(NONE),
        ("studio", "signMove") => signin::view::place(a.v(0).clone()).await.and(NONE),
        ("studio", "signHide") => signin::hide().await.and(NONE),
        ("studio", "signReload") => signin::reload().await.and(NONE),
        ("studio", "signOut") => signin::sign_out().await.and(NONE),
        ("studio", "signClose") => {
            signin::close();
            NONE
        }
        ("studio", "family") => catalog::choose_family(a.s(0), a.s(1)).and(NONE),
        ("studio", "importFlow") => match exports::ask_files("Workflow exported with “Export (API)”", "Workflow", &["json"], false).await.pop() {
            Some(path) => {
                let text = std::fs::read_to_string(&path).map_err(|_| fault("This file can’t be read."))?;
                let made = flow::install(&text, stem(&path.file_name().unwrap_or_default().to_string_lossy()))?;
                // Les retouches de PhotoCraft suivent aussi le dernier workflow importé.
                settings::set(&json!({ "comfyWorkflow": text }))?;
                give(json!({ "id": made["id"], "name": made["name"] }))
            }
            None => NONE,
        },
        ("studio", "removeFlow") => flow::remove(a.s(0)).and(NONE),
        ("studio", "state") => queue::state(),
        ("studio", "check") => queue::check().await,
        ("studio", "wake") => queue::wake().await,
        ("studio", "generate") => give(queue::add(a.v(0), a.n(1), a.v(2)).await?),
        ("studio", "retry") => queue::retry(a.s(0), a.v(1)).and(NONE),
        ("studio", "forget") => queue::forget(a.s(0)).and(NONE),
        ("studio", "cancel") => give(queue::cancel(a.s(0)).await?),
        ("studio", "clear") => queue::clear().await.and(NONE),
        ("studio", "images") => {
            let query = a.v(0).clone();
            heavy(move || gallery::list(&query)).await
        }
        ("studio", "refresh") => {
            gallery::refresh();
            NONE
        }
        ("studio", "readText") => give(read_settings(meta::from_text(a.s(0)))),
        ("studio", "readImage") => read_picture(BASE64.decode(a.s(0)).unwrap_or_default()),
        ("studio", "pickImage") => match exports::ask_files("Image made with ComfyUI", "PNG image", &["png"], false).await.pop() {
            Some(path) => read_picture(std::fs::read(path)?),
            None => NONE,
        },
        ("studio", "remove") => gallery::remove(a.s(0)).and(NONE),
        ("studio", "download") => give(gallery::download(a.s(0))?),
        ("studio", "openFolder") => gallery::open_folder(a.s(0)).and(NONE),
        ("studio", "play") => gallery::play(a.s(0)).and(NONE),
        ("studio", "useFor") => give(gallery::use_for(a.s(0), a.s(1), a.s(2))?),
        ("studio", "sharing") => Ok(comfy::sharing()),
        ("studio", "share") => comfy::share(a.on(0)).await,

        ("craft", "list") => give(craft::list()?),
        ("craft", "get") => craft::get(a.s(0)),
        ("craft", "save") => craft::save(a.v(0), &BASE64.decode(a.s(1)).unwrap_or_default()).and(NONE),
        ("craft", "remove") => craft::remove(a.s(0)).and(NONE),
        ("craft", "pick") => craft::pick().await,
        ("craft", "use") => craft::keep(craft::read(a.s(0)).await?).await,
        ("craft", "keep") => craft::keep(BASE64.decode(a.s(0)).unwrap_or_default()).await,
        ("craft", "download") => {
            let bytes = BASE64.decode(a.s(1)).unwrap_or_default();
            if picture::sniff(&bytes) != "image/png" {
                return fail("This image can’t be saved.");
            }
            let path = exports::download_path(&format!("{}.png", a.s(0)))?;
            std::fs::write(&path, bytes)?;
            give(exports::delivered(&path)?)
        }
        ("craft", "fonts") => give(craft::fonts()?),
        ("craft", "addFonts") => craft::add_fonts().await,
        #[cfg(desktop)]
        ("craft", "cutout") => crate::retouch::cutout(a.s(0)).await,
        #[cfg(desktop)]
        ("craft", "detail") => crate::retouch::detail(a.s(0), a.v(1)).await,
        #[cfg(desktop)]
        ("craft", "upscale") => crate::retouch::upscale(a.v(0), a.v(1).as_i64().unwrap_or(0)).await,
        #[cfg(mobile)]
        ("craft", "cutout" | "detail" | "upscale") => fail("This tool needs ComfyUI: use the app on your computer."),

        ("comfy", "workflowInfo") => Ok(comfy::info().await),

        ("trending", "list") => give(store::list_trending()?),
        ("tags", "list") => give(store::list_tags()?),
        ("tags", "official") => give(protocol::known_tags().iter().map(|t| t["name"].clone()).collect::<Vec<_>>()),
        ("tags", "saveManual") => store::save_tag(&json!({ "tag": a.s(0).trim(), "total": a.v(1), "topChats": a.v(2), "topTitle": "", "fetchedAt": now_iso(), "source": "manuel" })).and(NONE),

        ("stats", "list") => give(store::list_stats()?),
        ("stats", "saveManual") => {
            let values = a.v(2).clone();
            let counters: Map<String, Value> = ["chats", "messageCount"].into_iter().filter(|k| !values[*k].is_null()).map(|k| (k.to_owned(), values[k].clone())).collect();
            store::add_stat(merge(values, json!({ "botId": a.s(0), "range": a.s(1), "takenAt": now_iso(), "source": "manuel" })))?;
            if !counters.is_empty() {
                store::update_bot(a.s(0), Value::Object(counters))?;
            }
            changed(&["stats", "bots"]);
            NONE
        }

        ("exports", "sheet") => give(exports::sheet(a.s(0))?),
        ("exports", "json") => give(exports::json(a.s(0))?),
        ("exports", "zip") => {
            let id = a.s(0).to_owned();
            give(heavy(move || exports::zip(&id)).await?)
        }
        ("exports", "card") => exports::card(a.s(0)).await,

        ("settings", "get") => Ok(settings::get()),
        ("settings", "set") => {
            // Le dossier de stockage ne change que par chooseStorageDir, qui copie les images.
            let mut patch = a.v(0).object();
            patch.shift_remove("storageDir");
            settings::set(&Value::Object(patch))
        }
        ("settings", "chooseStorageDir") => choose_storage().await,
        ("settings", "secretStatus") => Ok(secrets::status()),
        ("settings", "setSecret") => secrets::set(a.s(0), a.s(1)).await,

        ("backup", "create") => give(backup::create().await?),
        ("backup", "restore") => {
            let done = backup::restore().await?;
            if done && !cfg!(feature = "e2e") {
                tauri::async_runtime::spawn(async {
                    crate::util::sleep(400).await;
                    #[cfg(target_os = "android")]
                    let _ = crate::phone::call("restart", json!({})).await;
                    #[cfg(not(target_os = "android"))]
                    app().restart();
                });
            }
            give(done)
        }
        ("update", "state") => Ok(update::state()),
        ("update", "install") => update::install().await,
        ("update", "check") => update::check().await,
        ("log", "list") => give(store::list_log()?),
        _ => Err(crate::error::AppError::new(format!("Unknown method: {ns}.{method}"), "IPC")),
    }
}

/// Sites que l'app accepte d'ouvrir dans mon navigateur.
pub fn open_external(raw: &str) -> Res<()> {
    let url = Url::parse(raw).map_err(|_| fault("Link refused."))?;
    let known = ["janitorai.com", "discord.gg", "discord.com", "pixai.art", "tensor.art"];
    let allowed = url.host_str().is_some_and(|h| known.iter().any(|k| h == *k || h.ends_with(&format!(".{k}"))));
    if url.scheme() != "https" || !allowed {
        return fail("Link refused.");
    }
    // Un essai n'ouvre jamais mon vrai navigateur : il note l'adresse.
    if cfg!(feature = "e2e") {
        return Ok(std::fs::write(crate::core::data_dir().join("opened.txt"), url.as_str())?);
    }
    app().opener().open_url(url.as_str(), None::<&str>).map_err(|_| fault("Can’t open this link in your browser."))
}
fn known_slot(slot: &str) -> Res<()> {
    if SHARED["slotSpecs"].get(slot).is_some() { Ok(()) } else { fail("Unknown slot.") }
}
async fn ask_images(title: &str) -> Vec<PathBuf> {
    exports::ask_files(title, "Images", &IMAGE_EXTENSIONS, true).await
}
/// Tout devient WebP, comme sur Janitor. Un GIF garde son animation, une image perso son fichier d'origine.
async fn import_files(bot_id: &str, slot: &str, paths: Vec<PathBuf>) -> Res<usize> {
    let folder = store::get_bot(bot_id)?["folder"].text();
    let private = slot == "perso";
    let dir = store::image_dir(&folder, private);
    std::fs::create_dir_all(&dir)?;
    for path in &paths {
        let shown = path.to_string_lossy();
        let ext = extension(&shown);
        if !IMAGE_EXTENSIONS.contains(&ext.as_str()) {
            return fail(format!("Unsupported format: {}.", if ext.is_empty() { "unknown" } else { &ext }));
        }
        let bytes = tokio::fs::read(path).await?;
        let convert = !private && ext != "webp" && ext != "gif";
        let bytes = if convert { picture::to_webp(&path.file_name().unwrap_or_default().to_string_lossy(), bytes).await? } else { bytes };
        let name = store::free_image_name(&folder, slot, if convert { "webp" } else { &ext })?;
        std::fs::write(dir.join(&name), bytes)?;
        store::add_image(bot_id, slot, &name, json!({}))?;
    }
    changed(&["images"]);
    Ok(paths.len())
}
async fn remove_bot(id: &str) -> Res<()> {
    let bot = store::get_bot(id)?;
    if let Some(janitor_id) = bot["janitorId"].opt_text() {
        if !auth::is_connected() {
            return fail("Sign in to Janitor first: this bot is also deleted there.");
        }
        let result = protocol::delete_character(&janitor_id).await;
        let detail = result.as_ref().map_or_else(|e| e.message.clone(), |()| "Accepted by Janitor".into());
        store::add_log(json!({
            "botId": null, "botTitle": bot["title"], "action": "Delete a character", "field": "Character", "before": bot["title"], "after": "", "ok": result.is_ok(), "detail": detail
        }))?;
        changed(&["log"]);
        result?;
    }
    team::stop(id).await?;
    store::remove_bot(id)?;
    changed(&["bots"]);
    Ok(())
}
async fn choose_storage() -> Res<Value> {
    #[cfg(desktop)]
    if let Some(dir) = exports::ask_folder("Image storage folder").await {
        let (from, to) = (store::bots_root(), dir.join("bots"));
        std::fs::create_dir_all(&from)?;
        let (own, picked) = (from.canonicalize()?, dir.canonicalize()?.join("bots"));
        if own == picked {
            return Ok(settings::get());
        }
        if picked.starts_with(&own) {
            return fail("Choose a folder outside the current one.");
        }
        if to.exists() {
            return fail("This folder already holds a “bots” subfolder. Choose another one.");
        }
        // On copie sans supprimer l'ancien dossier.
        heavy(move || backup::copy_tree(&from, &to)).await?;
        let next = settings::set(&json!({ "storageDir": dir }))?;
        changed(&["bots", "images"]);
        return Ok(next);
    }
    Ok(settings::get())
}
