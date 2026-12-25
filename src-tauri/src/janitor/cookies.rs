//! Les cookies de la page Janitor. Le site refuse toute demande dont les en-têtes dépassent 16 Ko (431) :
//! un cookie en double ou un traceur trop gros suffit à tout bloquer.
use std::collections::HashMap;

use super::window;
use crate::re;
use crate::util::{is_match};
#[cfg(desktop)]
use crate::util::now_ms;

#[derive(Clone, Debug, Default)]
pub struct Cookie {
    pub name: String,
    pub value: String,
    /// « .janitorai.com » vaut aussi pour les sous-domaines ; sans point, pour janitorai.com seulement. Vide sous Android.
    pub domain: String,
    pub path: String,
    /// En secondes. None : le temps de la session, ou inconnu.
    pub expires: Option<i64>,
    /// L'en-tête Set-Cookie qui le recrée. Vide sous Android, qui garde lui-même ses cookies.
    pub header: String,
}
/// Place laissée, d'une ouverture à l'autre, aux petits réglages du site (thème, bandeaux déjà fermés).
const EXTRAS: usize = 2048;

impl Cookie {
    fn weight(&self) -> usize {
        self.name.len() + self.value.len()
    }
    /// Cookie de session du site, hors cookies techniques.
    pub fn is_session(&self) -> bool {
        self.value.len() > 20 && is_match(re!("(?i)auth|session|token"), &self.name) && !is_match(re!("(?i)^_*cf|cf_|csrf|xsrf|verifier|state"), &self.name)
    }
    /// Preuve d'une vérification que j'ai passée moi-même : la perdre me la redemanderait.
    fn is_check(&self) -> bool {
        is_match(re!("(?i)^_*cf"), &self.name)
    }
    /// « sb-…-auth-token.1 » : le deuxième morceau de « sb-…-auth-token ».
    fn piece(&self) -> (&str, Option<u32>) {
        match self.name.rsplit_once('.').map(|(base, n)| (base, n.parse().ok())) {
            Some((base, Some(n))) => (base, Some(n)),
            _ => (&self.name, None),
        }
    }
}

/// Exemplaires périmés : pour chaque cookie, seul le domaine écrit en dernier compte. Tous les morceaux d'une session suivent
/// le même domaine, et un morceau après un trou n'est lu par personne.
pub fn copies(list: &[Cookie]) -> Vec<bool> {
    // Le plus récent expire le plus tard ; à égalité, celui que le site pose pour sa seule adresse.
    let mut best: HashMap<(&str, &str), (i64, bool, &str)> = HashMap::new();
    for c in list {
        let age = (c.expires.unwrap_or(0), !c.domain.starts_with('.'), c.domain.as_str());
        best.entry((c.piece().0, &c.path)).and_modify(|b| *b = age.max(*b)).or_insert(age);
    }
    let current: Vec<bool> = list.iter().map(|c| best[&(c.piece().0, c.path.as_str())].2 == c.domain).collect();
    let present = |base: &str, path: &str, n: u32| list.iter().zip(&current).any(|(c, on)| *on && c.path == path && c.piece() == (base, Some(n)));
    list.iter().zip(&current).map(|(c, on)| {
        let (base, n) = c.piece();
        let unread = c.name.starts_with("sb-") && n.is_some_and(|n| present(base, &c.path, 0) && !(0..n).all(|i| present(base, &c.path, i)));
        !on || unread
    }).collect()
}
/// Les cookies à jour, sans leurs doubles.
pub fn current(list: Vec<Cookie>) -> Vec<Cookie> {
    let old = copies(&list);
    list.into_iter().zip(old).filter(|(_, old)| !old).map(|(c, _)| c).collect()
}
/// Ce qui se garde d'une ouverture à l'autre : ma session, les vérifications passées, puis les plus petits réglages.
pub fn worth_keeping(list: Vec<Cookie>) -> Vec<Cookie> {
    let (mut kept, mut others): (Vec<_>, Vec<_>) = current(list).into_iter().partition(|c| c.is_session() || c.is_check());
    others.sort_by_key(Cookie::weight);
    let mut room = EXTRAS;
    kept.extend(others.into_iter().take_while(|c| {
        let fits = c.weight() <= room;
        room = room.saturating_sub(c.weight());
        fits
    }));
    kept
}
/// Ce dont Janitor se passe quand les en-têtes débordent : tout sauf ma session et les vérifications passées.
/// Les morceaux d'une session s'écrivent ensemble : un morceau bien plus vieux que le premier est un reste.
fn spare(list: &[Cookie]) -> Vec<Cookie> {
    let first = |c: &Cookie| list.iter().find(|o| o.piece() == (c.piece().0, Some(0)) && o.path == c.path && o.domain == c.domain).and_then(|o| o.expires);
    list.iter().filter(|c| {
        let leftover = c.name.starts_with("sb-") && c.piece().1.is_some() && matches!((first(c), c.expires), (Some(newest), Some(mine)) if mine + 60 < newest);
        leftover || !(c.is_session() || c.is_check())
    }).cloned().collect()
}

/// Retire les doubles. Rend vrai s'il y en avait.
pub async fn tidy(win: &window::Page) -> bool {
    let list = window::cookies(win).await;
    let old = copies(&list);
    let old: Vec<Cookie> = list.into_iter().zip(old).filter(|(_, old)| *old).map(|(c, _)| c).collect();
    if old.is_empty() {
        return false;
    }
    window::remove_cookies(win, old).await;
    true
}
/// Janitor vient de refuser une demande trop lourde : allège, d'abord les doubles, puis tout ce dont il se passe.
/// Rend faux quand il n'y a plus rien à retirer.
pub async fn lighten(win: &window::Page) -> bool {
    if tidy(win).await {
        return true;
    }
    let extra = spare(&window::cookies(win).await);
    if extra.is_empty() {
        return false;
    }
    window::remove_cookies(win, extra).await;
    true
}
/// Expiré : ni remis, ni compté.
#[cfg(desktop)]
pub fn is_over(c: &Cookie) -> bool {
    c.expires.is_some_and(|at| at * 1000 < now_ms())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cookie(name: &str, domain: &str, expires: i64) -> Cookie {
        Cookie { name: name.into(), value: format!("{expires}-{}", "x".repeat(40)), domain: domain.into(), path: "/".into(), expires: Some(expires), header: String::new() }
    }
    fn names(list: &[Cookie]) -> Vec<String> {
        list.iter().map(|c| format!("{}{}", c.name, if c.domain.starts_with('.') { "*" } else { "" })).collect()
    }
    #[test]
    fn keeps_the_newest_copy() {
        let list = vec![cookie("a", ".janitorai.com", 100), cookie("a", "janitorai.com", 200), cookie("b", ".janitorai.com", 300), cookie("b", "janitorai.com", 200), cookie("c", ".janitorai.com", 5), cookie("d", ".janitorai.com", 7), cookie("d", "janitorai.com", 7)];
        assert_eq!(names(&current(list)), ["a", "b*", "c*", "d"]);
        // Une autre adresse du site n'est pas un double.
        let list = vec![cookie("a", "janitorai.com", 1), Cookie { path: "/login".into(), ..cookie("a", "janitorai.com", 2) }];
        assert_eq!(current(list).len(), 2);
    }
    #[test]
    fn a_split_session_stays_whole() {
        let old = (0..4).map(|n| cookie(&format!("sb-auth-auth-token.{n}"), ".janitorai.com", 100));
        let new = (0..2).map(|n| cookie(&format!("sb-auth-auth-token.{n}"), "janitorai.com", 200));
        assert_eq!(names(&current(old.chain(new).collect())), ["sb-auth-auth-token.0", "sb-auth-auth-token.1"]);
        let hole = [0, 1, 3].map(|n| cookie(&format!("sb-auth-auth-token.{n}"), "janitorai.com", 200));
        assert_eq!(current(hole.to_vec()).len(), 2);
        // Un nom à points ordinaire n'est pas un morceau de session.
        assert_eq!(current(vec![cookie("_ga.0", "janitorai.com", 1), cookie("_ga.7", "janitorai.com", 1)]).len(), 2);
    }
    #[test]
    fn only_the_session_and_small_settings_last() {
        let big = Cookie { value: "x".repeat(4000), ..cookie("tracker", ".janitorai.com", 9) };
        let list = vec![big, cookie("sb-auth-auth-token.0", "janitorai.com", 9), cookie("cf_clearance", ".janitorai.com", 9), cookie("theme", "janitorai.com", 9)];
        assert_eq!(names(&worth_keeping(list.clone())), ["sb-auth-auth-token.0", "cf_clearance*", "theme"]);
        assert_eq!(names(&spare(&list)), ["tracker*", "theme"]);
    }
    #[test]
    fn a_leftover_piece_is_spare() {
        let list = vec![cookie("sb-auth-auth-token.0", "janitorai.com", 1000), cookie("sb-auth-auth-token.1", "janitorai.com", 1000), cookie("sb-auth-auth-token.2", "janitorai.com", 100)];
        assert_eq!(names(&spare(&list)), ["sb-auth-auth-token.2"]);
    }
    #[test]
    fn technical_cookies_are_not_a_session() {
        assert!(cookie("sb-auth-auth-token.0", "", 1).is_session());
        for name in ["cf_clearance", "__cf_bm", "sb-x-code-verifier"] {
            assert!(!cookie(name, "", 1).is_session(), "{name}");
        }
        assert!(!Cookie { value: "short".into(), ..cookie("session", "", 1) }.is_session());
    }
}
