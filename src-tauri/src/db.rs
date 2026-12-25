//! SQLite. Une ligne est un objet JSON aux noms de l'interface (camelCase).
use std::cell::RefCell;
use std::path::PathBuf;

use parking_lot::ReentrantMutex;
use rusqlite::{Connection, types::ValueRef};
use serde_json::{Map, Value, json};

use crate::core::data_dir;
use crate::error::{AppError, Res, fail};
use crate::util::{Js, number};

/// Chaque migration est appliquée une seule fois, dans l'ordre. Ne jamais modifier une migration livrée : en ajouter une.
/// Les six premières sont celles de la version Electron : une base importée s'ouvre telle quelle.
const MIGRATIONS: [&str; 14] = [
    include_str!("migrations/1.sql"), include_str!("migrations/2.sql"), include_str!("migrations/3.sql"),
    include_str!("migrations/4.sql"), include_str!("migrations/5.sql"), include_str!("migrations/6.sql"), include_str!("migrations/7.sql"),
    include_str!("migrations/8.sql"), include_str!("migrations/9.sql"), include_str!("migrations/10.sql"), include_str!("migrations/11.sql"), include_str!("migrations/12.sql"), include_str!("migrations/13.sql"),
    include_str!("migrations/14.sql"),
];
pub const LATEST: i64 = MIGRATIONS.len() as i64;

static DB: ReentrantMutex<RefCell<Option<Connection>>> = ReentrantMutex::new(RefCell::new(None));

pub fn db_path() -> PathBuf {
    data_dir().join("studio.db")
}
pub fn prepare(db: &Connection) -> Res<()> {
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > LATEST {
        return fail("This database comes from a newer version of the app.");
    }
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
        db.execute_batch(&format!("BEGIN; {sql}\n PRAGMA user_version = {}; COMMIT;", i + 1))?;
    }
    Ok(())
}
pub fn open() -> Res<()> {
    let guard = DB.lock();
    if guard.borrow().is_none() {
        let db = Connection::open(db_path())?;
        prepare(&db)?;
        *guard.borrow_mut() = Some(db);
    }
    Ok(())
}
pub fn close() {
    DB.lock().borrow_mut().take();
}
pub fn with<T>(work: impl FnOnce(&Connection) -> Res<T>) -> Res<T> {
    let guard = DB.lock();
    let db = guard.borrow();
    work(db.as_ref().ok_or_else(|| AppError::new("The database is closed.", "INTERNAL"))?)
}
/// Copie cohérente de la base, même pendant qu'elle sert.
pub fn copy_to(path: &std::path::Path) -> Res<()> {
    with(|db| Ok(db.execute("VACUUM INTO ?1", [path.to_string_lossy()]).map(|_| ())?))
}

fn bind(value: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as Sql;
    match value {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(i64::from(*b)),
        Value::Number(n) => n.as_i64().map_or_else(|| Sql::Real(n.as_f64().unwrap_or(0.0)), Sql::Integer),
        Value::String(s) => Sql::Text(s.clone()),
        other => Sql::Text(other.to_string()),
    }
}
#[macro_export]
macro_rules! args {
    ($($v:expr),* $(,)?) => { &[$(serde_json::json!($v)),*] as &[serde_json::Value] };
}

pub fn all(sql: &str, args: &[Value]) -> Res<Vec<Value>> {
    with(|db| {
        let mut statement = db.prepare_cached(sql)?;
        let names: Vec<String> = statement.column_names().map(str::to_owned).collect();
        let mut rows = statement.query(rusqlite::params_from_iter(args.iter().map(bind)))?;
        let mut out = Vec::new();
        while let Some(row) = rows.next()? {
            let mut map = Map::with_capacity(names.len());
            for (i, name) in names.iter().enumerate() {
                map.insert(name.clone(), match row.get_ref(i)? {
                    ValueRef::Null | ValueRef::Blob(_) => Value::Null,
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Real(f) => number(f),
                    ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
                });
            }
            out.push(Value::Object(map));
        }
        Ok(out)
    })
}
pub fn one(sql: &str, args: &[Value]) -> Res<Option<Value>> {
    Ok(all(sql, args)?.into_iter().next())
}
pub fn run(sql: &str, args: &[Value]) -> Res<usize> {
    with(|db| Ok(db.prepare_cached(sql)?.execute(rusqlite::params_from_iter(args.iter().map(bind)))?))
}
/// Tout passe, ou rien. Une transaction dans une autre en fait partie.
pub fn transaction<T>(work: impl FnOnce() -> Res<T>) -> Res<T> {
    let _held = DB.lock();
    if !with(|db| Ok(db.is_autocommit()))? {
        return work();
    }
    with(|db| Ok(db.execute_batch("BEGIN IMMEDIATE")?))?;
    match work() {
        Ok(value) => {
            with(|db| Ok(db.execute_batch("COMMIT")?))?;
            Ok(value)
        }
        Err(error) => {
            let _ = with(|db| Ok(db.execute_batch("ROLLBACK")?));
            Err(error)
        }
    }
}

/// Colonnes d'une table, avec celles qui portent du JSON ou un booléen.
pub struct Table {
    pub name: &'static str,
    pub columns: &'static [&'static str],
    pub json: &'static [&'static str],
    pub bool: &'static [&'static str],
}
fn snake(key: &str) -> String {
    let mut out = String::with_capacity(key.len() + 4);
    for c in key.chars() {
        if c.is_ascii_uppercase() {
            out.push('_');
        }
        out.push(c.to_ascii_lowercase());
    }
    out
}
impl Table {
    pub fn read(&self, row: &Value) -> Value {
        Value::Object(self.columns.iter().map(|key| {
            let raw = &row[snake(key)];
            let value = if self.json.contains(key) {
                raw.as_str().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Value::Null)
            } else if self.bool.contains(key) {
                json!(raw == 1)
            } else {
                raw.clone()
            };
            ((*key).to_owned(), value)
        }).collect())
    }
    fn write(&self, key: &str, value: &Value) -> Value {
        if self.json.contains(&key) {
            if value.is_null() { Value::Null } else { json!(value.to_string()) }
        } else if self.bool.contains(&key) {
            json!(i64::from(value.truthy()))
        } else {
            value.clone()
        }
    }
    pub fn insert(&self, value: &Value) -> Res<()> {
        let keys: Vec<&str> = self.columns.iter().copied().filter(|k| value.get(k).is_some()).collect();
        let args: Vec<Value> = keys.iter().map(|k| self.write(k, &value[*k])).collect();
        let names: Vec<String> = keys.iter().map(|k| snake(k)).collect();
        run(&format!("INSERT INTO {} ({}) VALUES ({})", self.name, names.join(","), vec!["?"; keys.len()].join(",")), &args)?;
        Ok(())
    }
    /// Ne touche que les colonnes permises et présentes.
    pub fn patch(&self, id: &str, patch: &Value, allowed: impl Fn(&str) -> bool) -> Res<()> {
        let keys: Vec<&str> = self.columns.iter().copied().filter(|k| *k != "id" && allowed(k) && patch.get(k).is_some()).collect();
        if keys.is_empty() {
            return Ok(());
        }
        let mut args: Vec<Value> = keys.iter().map(|k| self.write(k, &patch[*k])).collect();
        args.push(json!(id));
        let sets: Vec<String> = keys.iter().map(|k| format!("{} = ?", snake(k))).collect();
        run(&format!("UPDATE {} SET {} WHERE id = ?", self.name, sets.join(",")), &args)?;
        Ok(())
    }
}
