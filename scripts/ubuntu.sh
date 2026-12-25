#!/bin/bash
# Fabrique l'AppImage et le .deb dans un Ubuntu 22.04 isolé, pour qu'ils marchent aussi sur les Linux moins récents que ce PC
# (glibc 2.35 : Ubuntu 22.04, Mint 21, Debian 12 et plus). Fabriqués ici, ils demanderaient la glibc de ce PC.
#   scripts/ubuntu.sh [options de « tauri build »]
# Rien n'est installé sur ce PC : tout est dans ~/.cache/evanitor-ubuntu, à effacer avec « unshare --map-auto --map-root-user rm -rf ».
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); U=${XDG_CACHE_HOME:-$HOME/.cache}/evanitor-ubuntu
NODE=node-v24.24.0-linux-x64; NODE_SHA=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
BASE=ubuntu-base-22.04.5-base-amd64.tar.gz
export ROOT U NODE HOME
mkdir -p "$U/dl" "$U/root" "$U/target"

inside() { # la commande tourne en « root » de cet Ubuntu seulement, avec mes droits ordinaires sur ce PC
  unshare --map-auto --map-root-user --mount --pid --fork bash -euc '
    R=$U/root
    mount --rbind /proc $R/proc; mount --rbind /dev $R/dev; mount -t tmpfs tmpfs $R/tmp
    cp -L /etc/resolv.conf $R/etc/resolv.conf
    mkdir -p "$R$ROOT" $R/build $R$HOME/.cargo/registry $R$HOME/.rustup
    mount --bind "$ROOT" "$R$ROOT"; mount --bind $U/target $R/build
    mount --bind $HOME/.cargo/registry $R$HOME/.cargo/registry; mount --bind $HOME/.rustup $R$HOME/.rustup
    TC=$(basename $(ls -d $HOME/.rustup/toolchains/stable-x86_64-unknown-linux-gnu))
    exec chroot $R /usr/bin/env -i HOME=$HOME PATH=$HOME/.rustup/toolchains/$TC/bin:/opt/$NODE/bin:/usr/bin:/bin:/usr/sbin:/sbin LANG=C.UTF-8 DEBIAN_FRONTEND=noninteractive \
      CARGO_TARGET_DIR=/build APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true RUSTC_WRAPPER="$ROOT/scripts/rustc-anonyme.sh" \
      CFLAGS=-ffile-prefix-map=$HOME=/build CXXFLAGS=-ffile-prefix-map=$HOME=/build bash -euc "cd \"$ROOT\"; $1"' _ "$1"
}

if [ ! -e "$U/pret" ]; then
  echo 'Préparation de l’Ubuntu isolé (une seule fois)…'
  cd "$U/dl"
  [ -e "$BASE" ] || { curl -fsSLO "https://cdimage.ubuntu.com/ubuntu-base/releases/22.04/release/SHA256SUMS"; curl -fsSLO "https://cdimage.ubuntu.com/ubuntu-base/releases/22.04/release/$BASE"; }
  grep "$BASE" SHA256SUMS | sha256sum -c -
  [ -e "$NODE.tar.xz" ] || curl -fsSLO "https://nodejs.org/dist/${NODE:5:8}/$NODE.tar.xz"
  echo "$NODE_SHA  $NODE.tar.xz" | sha256sum -c -
  [ -e "$U/root/usr" ] || unshare --map-auto --map-root-user tar xpf "$BASE" -C "$U/root" --numeric-owner
  unshare --map-auto --map-root-user bash -euc 'mkdir -p $U/root/opt; tar xJf $U/dl/$NODE.tar.xz -C $U/root/opt'
  inside "sed -i 's/^# deb /deb /' /etc/apt/sources.list; echo 'APT::Sandbox::User \\\"root\\\";' > /etc/apt/apt.conf.d/99root; echo force-unsafe-io > /etc/dpkg/dpkg.cfg.d/99vite; apt-get update -q
    apt-get install -yq --no-install-recommends ca-certificates build-essential pkg-config curl file patchelf xdg-utils cmake clang desktop-file-utils xz-utils \
      libwebkit2gtk-4.1-dev librsvg2-dev libdbus-1-dev libssl-dev glib-networking xvfb xauth dbus \
      libgstreamer1.0-dev gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-pulseaudio gstreamer1.0-fdkaac"
  touch "$U/pret"
fi
if [ "${1:-}" = --shell ]; then inside "$2"; else
  inside "npx tauri build$([ $# = 0 ] || printf ' %q' "$@")"
fi
