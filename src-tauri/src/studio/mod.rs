//! Studio → Create : ComfyUI derrière une interface simple. L'interface ne voit que des réglages ; les nœuds restent ici.
//! `flow` : workflows et correspondance ; `catalog` : listes de ComfyUI ; `queue` : file et progression ; `gallery` : images ; `online` : le même travail sur un site, dont les règles sont dans `pixai` et `tensor`  ; `signin` : la vraie page d'un site dans l'app, pour en rapporter ma clé (Tensor.Art) ou y faire mes images sans clé (PixAI) ; `meta` : réglages lus.
pub mod catalog;
pub mod flow;
pub mod gallery;
pub mod meta;
pub mod online;
pub mod pixai;
pub mod queue;
pub mod signin;
pub mod tensor;
