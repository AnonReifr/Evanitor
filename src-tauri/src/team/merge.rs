//! Deux personnes écrivent en même temps : fusion à trois, à partir du dernier état commun.
//! `mine` arrive sur `theirs`. Un texte se fusionne mot par mot, une liste par identifiant ; rien d'écrit n'est perdu.
//! Même code dans src/rules/merge.ts : tests/shared.test.ts compare les deux.
use serde_json::{Map, Value};

use crate::util::Js;

// ───────────── Textes ─────────────
struct Hunk<'a> {
    start: usize,
    end: usize,
    text: Vec<&'a str>,
}
/// Au-delà, un seul grand changement : la comparaison fine coûterait trop.
const LIMIT: usize = 1_000_000;

/// Mots, blancs, et chaque autre signe à part.
fn words(text: &str) -> Vec<&str> {
    let kind = |c: char| if c.is_alphanumeric() || c == '_' { 1 } else if c.is_whitespace() { 2 } else { 0 };
    let mut out = Vec::new();
    let (mut from, mut last) = (0, 0);
    for (at, c) in text.char_indices() {
        let now = kind(c);
        if at > from && (now != last || now == 0) {
            out.push(&text[from..at]);
            from = at;
        }
        last = now;
    }
    if from < text.len() {
        out.push(&text[from..]);
    }
    out
}
fn letters(text: &str) -> Vec<&str> {
    text.char_indices().map(|(at, c)| &text[at..at + c.len_utf8()]).collect()
}
/// Ce qui a changé entre deux suites de morceaux, sans leur début ni leur fin communs.
fn span<'a>(a: &[&str], b: &[&'a str]) -> Hunk<'a> {
    let start = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let tail = a[start..].iter().rev().zip(b[start..].iter().rev()).take_while(|(x, y)| x == y).count();
    Hunk { start, end: a.len() - tail, text: b[start..b.len() - tail].to_vec() }
}
fn hunks<'a>(a: &[&str], b: &[&'a str]) -> Vec<Hunk<'a>> {
    let whole = span(a, b);
    let (old, next) = (&a[whole.start..whole.end], &whole.text);
    if old.is_empty() && next.is_empty() {
        return Vec::new();
    }
    if old.is_empty() || next.is_empty() || old.len() * next.len() > LIMIT {
        return vec![whole];
    }
    let width = next.len() + 1;
    let mut common = vec![0u32; (old.len() + 1) * width];
    for i in (0..old.len()).rev() {
        for j in (0..next.len()).rev() {
            common[i * width + j] = if old[i] == next[j] { common[(i + 1) * width + j + 1] + 1 } else { common[(i + 1) * width + j].max(common[i * width + j + 1]) };
        }
    }
    let mut out: Vec<Hunk> = Vec::new();
    let (mut i, mut j, mut open) = (0, 0, false);
    while i < old.len() || j < next.len() {
        if i < old.len() && j < next.len() && old[i] == next[j] {
            (i, j, open) = (i + 1, j + 1, false);
            continue;
        }
        if !open {
            out.push(Hunk { start: whole.start + i, end: whole.start + i, text: Vec::new() });
            open = true;
        }
        let hunk = out.last_mut().expect("just opened");
        if j >= next.len() || (i < old.len() && common[(i + 1) * width + j] >= common[i * width + j + 1]) {
            i += 1;
            hunk.end += 1;
        } else {
            hunk.text.push(next[j]);
            j += 1;
        }
    }
    out
}
/// Le même passage touché des deux côtés : lettre par lettre, puis l'un après l'autre.
fn both(base: &str, mine: &str, theirs: &str) -> String {
    if mine == theirs || mine == base {
        return theirs.to_owned();
    }
    if theirs == base {
        return mine.to_owned();
    }
    let (old, m, t) = (letters(base), letters(mine), letters(theirs));
    let (a, b) = (span(&old, &t), span(&old, &m));
    let two = |x: &Hunk, y: &Hunk| [old[..x.start].concat(), x.text.concat(), old[x.end..y.start].concat(), y.text.concat(), old[y.end..].concat()].concat();
    if a.end <= b.start {
        two(&a, &b)
    } else if b.end <= a.start {
        two(&b, &a)
    } else {
        [old[..a.start.min(b.start)].concat(), a.text.concat(), b.text.concat(), old[a.end.max(b.end)..].concat()].concat()
    }
}
pub fn merge_text(base: &str, mine: &str, theirs: &str) -> String {
    if mine == theirs || mine == base {
        return theirs.to_owned();
    }
    if theirs == base {
        return mine.to_owned();
    }
    let (old, new_a, new_b) = (words(base), words(theirs), words(mine));
    let (a, b) = (hunks(&old, &new_a), hunks(&old, &new_b));
    // Le passage de `start` à `end`, vu d'un côté.
    let seen = |start: usize, end: usize, list: &[Hunk]| {
        let (mut out, mut at) = (String::new(), start);
        for h in list {
            out += &old[at..h.start].concat();
            out += &h.text.concat();
            at = h.end;
        }
        out + &old[at..end].concat()
    };
    let (mut out, mut at, mut i, mut j) = (String::new(), 0, 0, 0);
    while i < a.len() || j < b.len() {
        let mut from_a = match (a.get(i), b.get(j)) {
            (Some(x), Some(y)) => (x.start, x.end) <= (y.start, y.end),
            (x, _) => x.is_some(),
        };
        let mut from_b = !from_a;
        let first = if from_a { &a[i] } else { &b[j] };
        let (start, mut end) = (first.start, first.end);
        let (i0, j0) = (i, j);
        loop {
            let near = |h: Option<&Hunk>| h.is_some_and(|h| h.start < end || (h.start == start && start == end));
            if from_a || near(a.get(i)) {
                end = end.max(a[i].end);
                i += 1;
                from_a = false;
            } else if from_b || near(b.get(j)) {
                end = end.max(b[j].end);
                j += 1;
                from_b = false;
            } else {
                break;
            }
        }
        out += &old[at..start].concat();
        out += &both(&old[start..end].concat(), &seen(start, end, &b[j0..j]), &seen(start, end, &a[i0..i]));
        at = end;
    }
    out + &old[at..].concat()
}

// ───────────── Listes et fiches ─────────────
fn find<'a>(list: &'a [Value], id: &str) -> Option<&'a Value> {
    list.iter().find(|x| x["id"] == id)
}
fn merge_keyed(base: &[Value], mine: &[Value], theirs: &[Value]) -> Value {
    let kept = |list: &[Value], other: &[Value]| list.iter().map(|x| x["id"].str().to_owned()).filter(|id| find(other, id).is_some()).collect::<Vec<_>>();
    // J'ai changé l'ordre : le mien. Sinon, celui de l'autre.
    let (lead, other) = if kept(mine, base) != kept(base, mine) { (mine, theirs) } else { (theirs, mine) };
    // Retiré d'un côté : il ne revient que si l'autre côté l'a changé entre-temps.
    let stays = |item: &Value, elsewhere: &[Value]| {
        let id = item["id"].str();
        find(elsewhere, id).is_some() || find(base, id).is_none_or(|before| before != item)
    };
    let mut ids: Vec<&str> = lead.iter().filter(|x| stays(x, other)).map(|x| x["id"].str()).collect();
    for (at, item) in other.iter().enumerate() {
        let id = item["id"].str();
        if find(lead, id).is_some() || !stays(item, lead) {
            continue;
        }
        let place = other[..at].iter().rev().find_map(|before| ids.iter().position(|x| before["id"] == *x)).map_or(0, |p| p + 1);
        ids.insert(place, id);
    }
    let empty = Value::Object(Map::new());
    ids.iter().filter_map(|id| match (find(mine, id), find(theirs, id)) {
        (Some(m), Some(t)) => Some(merge3(find(base, id).unwrap_or(&empty), m, t)),
        (m, t) => m.or(t).cloned(),
    }).collect()
}

pub fn merge3(base: &Value, mine: &Value, theirs: &Value) -> Value {
    if mine == base || mine == theirs {
        return theirs.clone();
    }
    if theirs == base {
        return mine.clone();
    }
    match (mine, theirs) {
        (Value::String(m), Value::String(t)) => Value::String(merge_text(base.str(), m, t)),
        (Value::Array(m), Value::Array(t)) => {
            let old = base.items();
            let all = |test: fn(&Value) -> bool| m.iter().chain(t).chain(old).all(test);
            if all(Value::is_string) {
                let stay = t.iter().filter(|x| m.contains(x) || !old.contains(x));
                stay.chain(m.iter().filter(|x| !t.contains(x) && !old.contains(x))).cloned().collect()
            } else if all(|x| x["id"].is_string()) {
                merge_keyed(old, m, t)
            } else {
                mine.clone()
            }
        }
        (Value::Object(m), Value::Object(t)) => {
            let keys = t.keys().chain(m.keys().filter(|k| !t.contains_key(*k)));
            Value::Object(keys.map(|k| (k.clone(), merge3(&base[k], &mine[k], &theirs[k]))).collect())
        }
        _ => mine.clone(),
    }
}
