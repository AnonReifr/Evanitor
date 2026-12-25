//! Règles pures, partagées avec l'interface. Les textes, thèmes et motifs viennent de `shared.json`,
//! généré depuis `src/rules` ; `parity.json` vérifie que les deux côtés donnent les mêmes résultats.
pub mod bio;
pub mod chat;
pub mod endpoints;
pub mod images;
pub mod lint;
pub mod lorebook;
pub mod script;
pub mod sheet;

use std::sync::LazyLock;

use serde_json::Value;

pub static SHARED: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("shared.json")).expect("shared.json"));

#[cfg(test)]
mod parity;
