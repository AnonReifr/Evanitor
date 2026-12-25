//! Réseau hors de la page Janitor : images publiques, dépôts signés, IA, Discord, ComfyUI. Aucun cookie, jamais.
use std::sync::LazyLock;
use std::time::Duration;

use reqwest::{Client, ClientBuilder, redirect::Policy};

/// Nom honnête : l'app ne se fait passer pour aucun navigateur.
const AGENT: &str = concat!("Evanitor/", env!("CARGO_PKG_VERSION"));

/// À appeler avant toute connexion chiffrée.
pub fn crypto() {
    static CRYPTO: LazyLock<()> = LazyLock::new(|| {
        // ring se compile partout, Android compris ; il ne lui manque que l’échange de clés post-quantique.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    LazyLock::force(&CRYPTO);
}
fn builder() -> ClientBuilder {
    crypto();
    let builder = Client::builder().user_agent(AGENT).connect_timeout(Duration::from_secs(20));
    // Le vérificateur du système demande du code Java en plus : l'app apporte la liste de certificats de Mozilla.
    #[cfg(target_os = "android")]
    let builder = builder.tls_certs_only(webpki_root_certs::TLS_SERVER_ROOT_CERTS.iter().filter_map(|c| reqwest::Certificate::from_der(c).ok()));
    #[cfg(feature = "e2e")]
    let builder = crate::testport::network(builder);
    builder
}
/// Pour ce qui porte une clé : jamais de redirection vers une autre adresse.
pub static STRICT: LazyLock<Client> = LazyLock::new(|| builder().redirect(Policy::none()).build().expect("http client"));
pub static IMAGES: LazyLock<Client> = LazyLock::new(|| builder().redirect(Policy::limited(4)).build().expect("http client"));
