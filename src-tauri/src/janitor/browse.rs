//! Janitor sans son site : recherche, fiches, avis, créateurs, abonnements, favoris et notifications.
use serde_json::{Value, json};

use super::chats::my_profile;
use super::client::{Request, request};
use super::ops::strip_html;
use super::protocol::{call, official_tags, rows, total};
use crate::error::{Res, fail};
use crate::rules::endpoints::{custom_of, janitor_image, tags_of};
use crate::rules::lint::count_images;
use crate::util::{Js, encode, first_text, is_janitor_url, js_slice, merge, opt_number, parse_date, to_list};

/// Lecture demandée par un clic : elle passe devant celles d'arrière-plan.
async fn ask(label: &str, path: &str) -> Res<Value> {
    call(label, "GET", path, None, true).await
}
async fn send(label: &str, path: &str, data: Value) -> Res<()> {
    call(label, "POST", path, Some(data), true).await.map(drop)
}
fn cut(html: &Value, max: usize) -> String {
    js_slice(&strip_html(&html.text()), max).to_owned()
}
fn query(pairs: &[(&str, &str)]) -> String {
    pairs.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect::<Vec<_>>().join("&")
}

fn bot(c: &Value) -> Value {
    let tags = [tags_of(&c["tags"]), to_list(&c["custom_tags"])].concat();
    json!({
        "id": c["id"].opt_text().unwrap_or_else(|| c["character_id"].text()), "title": c["name"].text(), "avatarUrl": janitor_image(&c["avatar"], true),
        "tokens": opt_number(c["total_tokens"].num()), "chats": opt_number(c["stats"]["chat"].num()), "messageCount": opt_number(c["stats"]["message"].num()), "description": cut(&c["description"], 1200), "tags": tags,
        "creator": c["creator_name"].text(), "creatorId": c["creator_id"].text(), "bioImages": c["description"].as_str().map(count_images), "music": c["soundcloud_track_id"].text(), "online": true
    })
}
pub async fn list_bots(q: &Value) -> Res<Value> {
    let page = q["page"].num().unwrap_or(1.0).max(1.0);
    let (sort, search, tag) = (q["sort"].text(), q["search"].text().trim().to_owned(), q["tag"].text().trim().to_lowercase());
    let page_text = page.to_string();
    let creator = q["creatorId"].text();
    let mut pairs = vec![("page", page_text.as_str()), ("language", "en"), ("mode", "all")];
    if sort == "trending" || sort == "trending24" {
        pairs.extend([("sort", "latest"), ("special_mode", sort.as_str())]);
    } else {
        pairs.push(("sort", &sort));
    }
    if !search.is_empty() {
        pairs.push(("search", &search));
    }
    if !creator.is_empty() {
        pairs.push(("user_id[]", &creator));
    }
    for key in ["following", "favorites"] {
        if q[key].is_true() {
            pairs.push((key, "true"));
        }
    }
    let known = if tag.is_empty() { None } else { official_tags().await?.into_iter().find(|t| t["name"].str().to_lowercase() == tag).map(|t| t["id"].text()) };
    match &known {
        Some(id) => pairs.push(("tag_id[]", id)),
        None if !tag.is_empty() => pairs.push(("custom_tags[]", &tag)),
        None => {}
    }
    let json = ask(if search.is_empty() && tag.is_empty() { "Reading bots" } else { "Searching Janitor" }, &format!("/characters?{}", query(&pairs))).await?;
    let items: Vec<Value> = rows(&json).iter().map(bot).filter(|b| b["id"].truthy()).collect();
    let size = json["size"].num().unwrap_or(items.len() as f64);
    let more = !items.is_empty() && json["total"].num().is_none_or(|t| page * size < t);
    Ok(json!({ "items": items, "total": total(&json), "more": more }))
}
pub async fn read_bot(id: &str) -> Res<Value> {
    let c = ask("Opening the character", &format!("/characters/{}", encode(id))).await?;
    if c["id"].text().is_empty() {
        return fail("This character isn’t on Janitor any more.");
    }
    // La définition n'est là que si son créateur la montre.
    let personality = if c["showdefinition"].is_true() { c["personality"].text() } else { String::new() };
    let greetings = match to_list(&c["first_messages"]) {
        list if list.is_empty() => c["first_message"].opt_text().into_iter().collect(),
        list => list,
    };
    let definition = if personality.is_empty() { Value::Null } else { json!({ "personality": personality, "scenario": c["scenario"].text(), "examples": c["example_dialogs"].text() }) };
    Ok(merge(bot(&c), json!({
        "name": c["chat_name"].opt_text().unwrap_or_else(|| c["name"].text()), "bioHtml": c["description"].text(), "messages": opt_number(c["stats"]["message"].num()), "greetings": greetings,
        "allowProxy": c["allow_proxy"] != false, "definition": definition, "mine": c["creator_id"].truthy() && c["creator_id"].text() == super::ops::account_id()
    })))
}

// ───────────── Favoris et abonnements ─────────────
pub async fn set_favorite(id: &str, on: bool) -> Res<()> {
    send(if on { "Adding a favorite" } else { "Removing a favorite" }, if on { "/favorites/favorite" } else { "/favorites/unfavorite" }, json!({ "characterId": id })).await
}
fn creator(p: &Value) -> Value {
    let name = first_text(p, &["user_name", "name"]);
    json!({
        "id": first_text(p, &["user_id", "id"]), "name": if name.is_empty() { "Unknown" } else { &name }, "avatarUrl": janitor_image(&p["avatar"], false),
        "followers": opt_number(p["followers_count"].num()), "about": cut(&p["about_me"], 2000)
    })
}
pub async fn following() -> Res<Vec<Value>> {
    Ok(rows(&ask("Creators you follow", "/following/v2/myfollowing").await?).iter().map(creator).filter(|c| c["id"].truthy()).collect())
}
pub async fn set_follow(user: &str, on: bool) -> Res<()> {
    send(if on { "Follow a creator" } else { "Unfollow a creator" }, if on { "/following/follow" } else { "/following/unfollow" }, json!({ "userId": user })).await
}
pub async fn read_creator(id: &str) -> Res<Value> {
    let profile = ask("Opening the profile", &format!("/profiles/{}", encode(id))).await?;
    Ok(merge(creator(&profile), json!({ "id": id, "custom": custom_of(&profile) })))
}
pub async fn search_creators(search: &str, page: i64) -> Res<Value> {
    let number = page.to_string();
    let mut pairs = vec![("mode", "foryou"), ("page", number.as_str())];
    if !search.is_empty() {
        pairs.push(("search", search));
    }
    let json = ask("Searching creators", &format!("/profiles/search?{}", query(&pairs))).await?;
    let bot = |b: &Value| json!({ "id": b["id"].text(), "name": b["name"].text(), "avatarUrl": janitor_image(&b["avatar"], true), "messages": opt_number(b["message_count"].num()), "chats": opt_number(b["public_chat_count"].num()) });
    let items: Vec<Value> = rows(&json).iter().map(|p| merge(creator(p), json!({
        "id": first_text(p, &["id", "user_id"]), "verified": p["is_verified"].is_true(), "bots": opt_number(p["character_count"].num()),
        "top": p["character_avatar_previews"].items().iter().filter(|b| b["id"].truthy()).take(3).map(bot).collect::<Vec<_>>()
    }))).filter(|c| c["id"].truthy()).collect();
    let size = json["size"].num().unwrap_or(items.len() as f64);
    let more = !items.is_empty() && json["total"].num().is_some_and(|t| page as f64 * size < t);
    Ok(json!({ "items": items, "total": total(&json), "more": more }))
}

// ───────────── Avis ─────────────
fn review(r: &Value, me: &str, is_reply: bool) -> Value {
    let author = &r["user_profiles"];
    let name = first_text(author, &["user_name", "name"]);
    json!({
        "id": r["id"].text(), "userId": r["user_id"].text(), "userName": if name.is_empty() { "Unknown" } else { &name }, "avatarUrl": janitor_image(&author["avatar"], false),
        "text": r["content"].text(), "at": r["created_at"].text(), "likes": opt_number(Some(r["like_count"].num().unwrap_or(0.0))), "liked": r["is_liked_by_user"].is_true(),
        "positive": if is_reply { None } else { r["is_like"].as_bool() }, "replies": opt_number(Some(r["comment_count"].num().unwrap_or(0.0))),
        "pinned": r["is_pinned"].is_true(), "mine": r["user_id"].text() == me
    })
}
const PAGE: usize = 20;
async fn me() -> Res<String> {
    Ok(my_profile(false).await?["id"].text())
}
pub async fn reviews(character: &str, sort: &str, page: i64) -> Res<Value> {
    let json = ask("Reading comments", &format!("/reviews/{}?page={page}&size={PAGE}&sortBy={}", encode(character), encode(sort))).await?;
    let me = me().await?;
    let items: Vec<Value> = rows(&json).iter().map(|r| review(r, &me, false)).filter(|r| r["id"].truthy()).collect();
    Ok(json!({ "more": items.len() >= PAGE, "items": items, "total": null }))
}
pub async fn replies(review_id: &str) -> Res<Vec<Value>> {
    let me = me().await?;
    let mut list: Vec<Value> = rows(&ask("Reading replies", &format!("/reviews/comments/{}", encode(review_id))).await?).iter().map(|r| review(r, &me, true)).filter(|r| r["id"].truthy()).collect();
    list.sort_by_key(|r| parse_date(r["at"].str()));
    Ok(list)
}
pub async fn post_review(character: &str, text: &str, positive: bool) -> Res<()> {
    if text.trim().is_empty() {
        return fail("Write your comment first.");
    }
    send("Posting a comment", "/reviews", json!({ "character_id": character, "content": text.trim(), "is_like": positive })).await
}
pub async fn post_reply(review_id: &str, text: &str) -> Res<()> {
    if text.trim().is_empty() {
        return fail("Write your reply first.");
    }
    send("Posting a reply", "/reviews/comment", json!({ "content": text.trim(), "review_id": review_id })).await
}
pub async fn like(id: &str, is_reply: bool) -> Res<()> {
    send("Liking a comment", &format!("/reviews/like/{}/{}", if is_reply { "comment" } else { "review" }, encode(id)), json!({ "data": "" })).await
}
pub async fn delete_review(id: &str, is_reply: bool) -> Res<()> {
    call("Deleting a comment", "DELETE", &format!("/reviews/{}{}", if is_reply { "comment/" } else { "" }, encode(id)), None, true).await.map(drop)
}
/// Réservé au créateur du bot, comme sur Janitor.
pub async fn pin_review(id: &str, on: bool) -> Res<()> {
    let (label, method) = if on { ("Pinning a comment", "POST") } else { ("Unpinning a comment", "DELETE") };
    call(label, method, &format!("/reviews/{}/pin", encode(id)), Some(json!({ "data": "" })), true).await.map(drop)
}

// ───────────── GIF et stickers des commentaires ─────────────
/// Les seules adresses dont une image de commentaire peut venir, comme sur le site.
const GIF_HOSTS: [&str; 5] = ["static.klipy.com", "static1.klipy.com", "static2.klipy.com", "static.klipy.co", "klipy.media"];
fn gif_url(v: &Value) -> Option<String> {
    let url = reqwest::Url::parse(v.as_str()?).ok()?;
    (url.scheme() == "https" && url.port().is_none() && url.host_str().is_some_and(|h| GIF_HOSTS.contains(&h))).then(|| url.to_string())
}
fn read_gif(kind: &str, slug: &str, json: &Value) -> Value {
    let size = |k: &str| json[k].num().filter(|n| n.is_finite() && *n > 0.0 && *n < 10_000.0);
    let wrong = |k: &str, want: &str| json[k].as_str().is_some_and(|v| v != want);
    match (gif_url(&json["animatedUrl"]), size("width"), size("height")) {
        (Some(animated), Some(width), Some(height)) if !wrong("contentType", kind) && !wrong("slug", slug) => json!({
            "animatedUrl": animated, "stillUrl": gif_url(&json["stillUrl"]), "width": width, "height": height, "title": js_slice(json["title"].text().trim(), 300)
        }),
        _ => Value::Null,
    }
}
/// L'image désignée par [[gif:klipy:…]]. null : elle n'existe plus, ou son adresse n'est pas sûre.
pub async fn gif(kind: &str, slug: &str) -> Res<Value> {
    if !["gif", "sticker"].contains(&kind) || slug.is_empty() || slug.len() > 128 || !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return Ok(Value::Null);
    }
    let json = call("Reading a GIF", "GET", &format!("/reviews/gifs/item/{kind}/{slug}"), None, false).await?;
    Ok(read_gif(kind, slug, &json))
}

// ───────────── Notifications ─────────────
const NOTIFS: &str = "https://janitorai.com/notifs/api/notifications";
pub async fn notices(page: i64) -> Res<Value> {
    let me = me().await?;
    let url = format!("{NOTIFS}/{}?archived=false&limit={PAGE}&offset={}", encode(&me), (page.max(1) - 1) as usize * PAGE);
    let json = request(Request { first: true, ..Request::get("Your notifications", url) }).await?.json.unwrap_or(Value::Null);
    let items: Vec<Value> = json["notifications"].items().iter().map(|n| {
        let data = &n["data"];
        let link = n["redirect"]["url"].text();
        let url = if link.starts_with('/') { format!("https://janitorai.com{link}") } else { link };
        let person = ["reviewUserAvatar", "commentUserAvatar", "userAvatar"].iter().map(|k| &data[*k]).find(|v| !v.is_null()).unwrap_or(&Value::Null);
        json!({
            "id": n["id"].text(), "title": strip_html(&n["subject"].text()), "body": strip_html(&n["body"].text()), "name": strip_html(&first_text(data, &["characterName", "scriptTitle"])), "at": n["createdAt"].text(), "read": n["isRead"].is_true(),
            "avatarUrl": janitor_image(&data["characterAvatar"], true).or_else(|| janitor_image(person, false)), "url": if is_janitor_url(&url) { url } else { String::new() }
        })
    }).filter(|n| n["id"].truthy()).collect();
    Ok(json!({ "items": items, "total": null, "more": json["hasMore"].is_true() }))
}
/// id vide : toutes.
pub async fn read_notice(id: &str) -> Res<()> {
    let me = me().await?;
    let (url, data) = if id.is_empty() { (format!("{NOTIFS}/read-all/{}", encode(&me)), json!({})) } else { (format!("{NOTIFS}/{}/read", encode(id)), json!({ "userId": me })) };
    request(Request { label: "Marking as read".into(), method: "POST", url, body: Some(data.to_string()), first: true }).await.map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn une_image_de_commentaire_ne_vient_que_des_adresses_connues() {
        let good = json!({ "contentType": "gif", "slug": "a-b", "animatedUrl": "https://static.klipy.com/x.gif", "previewUrl": "https://static.klipy.com/p.webp", "stillUrl": null, "width": 320, "height": 200, "title": " Hop " });
        assert_eq!(read_gif("gif", "a-b", &good), json!({ "animatedUrl": "https://static.klipy.com/x.gif", "stillUrl": null, "width": 320.0, "height": 200.0, "title": "Hop" }));
        for bad in ["http://static.klipy.com/x.gif", "https://static.klipy.com.evil.example/x.gif", "https://user@evil.example/x.gif", "https://static.klipy.com:8443/x.gif", "javascript:alert(1)"] {
            assert_eq!(read_gif("gif", "a-b", &merge(good.clone(), json!({ "animatedUrl": bad }))), Value::Null, "{bad}");
        }
        assert_eq!(read_gif("sticker", "a-b", &good), Value::Null);
        assert_eq!(read_gif("gif", "autre", &good), Value::Null);
        assert_eq!(read_gif("gif", "a-b", &merge(good, json!({ "width": 0 }))), Value::Null);
    }
}
