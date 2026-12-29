#!/bin/bash
# VIG Mobile Community Edition. No installation during build, extraction or render.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
umask 077
live=/srv/www/vig-mobile-community
conf=/etc/grommunio-common/nginx
common=/usr/share/grommunio-common
entry=/etc/nginx/conf.d/grommunio.conf
map=$conf/upstreams.d/vig-mobile-community.conf
site=$conf/locations.d/vig-mobile-community.conf
auto=$conf/locations.d/vig-mobile-community-auto.conf
assets=(index.html styles.css mail.js eml-worker.js icon-192.png icon-512.png LICENSE-postal-mime.txt source.tar.gz)
fail() { printf '%s\n' "$*" >&2; exit 1; }
absent() { [[ ! -e $1 && ! -L $1 ]]; }
regular() { [[ -f $1 && ! -L $1 ]]; }
directory() { [[ -d $1 && ! -L $1 ]]; }
valid_host() {
  local name=$1 part
  [[ ${#name} -le 253 && $name =~ ^[a-z0-9.-]+$ && $name == *.* && $name != *..* && $name != *. && $name != .* ]] || return 1
  [[ ${name##*.} =~ ^[a-z][a-z0-9-]*$ && $name != *.localhost ]] || return 1
  local IFS=.
  for part in $name; do
    [[ ${#part} -le 63 && $part != -* && $part != *- ]] || return 1
  done
}
verify_package() {
  sha256sum --strict --check --status SHA256SUMS || fail "Package integrity check failed."
  local f
  for f in "${assets[@]}"; do regular "web/$f" || fail "Unexpected asset type."; done
  for f in devices site automatic; do regular "nginx/$f.conf" || fail "Unexpected template type."; done
}
render_file() { sed "s/__VIG_HOST__/$host/g" "$1"; }
render() {
  local target=$1 f
  mkdir -m 700 -- "$target" || fail "Use a fresh output directory."
  mkdir -- "$target/web" "$target/nginx"
  for f in "${assets[@]}"; do
    if [[ $f == index.html ]]; then render_file web/index.html >"$target/web/$f"
    else cp -- "web/$f" "$target/web/$f"; fi
  done
  for f in devices site automatic; do render_file "nginx/$f.conf" >"$target/nginx/$f.conf"; done
}
# Only local, certificate-validated, anonymous requests. No redirects or cookie jar.
fetch() {
  local path=$1
  shift
  curl -q --noproxy '*' --resolve "$host:443:127.0.0.1" --max-time 10 -sS "$@" "https://$host$path"
}
baseline() {
  local url=/web/client/resources/css/grommunio.css
  [[ $(fetch "$url" -o /dev/null -w '%{http_code}') == 200 ]] || return 1
  fetch "$url" -f | sha256sum
}
inactive() { [[ $(fetch /web/vig-mobile/ -o /dev/null -w '%{http_code}') == 404 ]]; }
nginx_check() { nginx -t -q >/dev/null 2>&1 || fail "Check the Nginx configuration."; }
reload() { nginx_check; systemctl reload nginx || fail "Reload failed."; sleep 1; }
same_template() { regular "$1" && render_file "$2" | cmp -s - "$1"; }
verify_live() {
  directory "$live" && directory "$live/app" || fail "No managed installation."
  same_template "$map" nginx/devices.conf && same_template "$site" nginx/site.conf ||
    fail "Host or configuration mismatch. Keep the matching setup package."
  absent "$auto" || same_template "$auto" nginx/automatic.conf || fail "Unknown automatic routing file."
  local f
  for f in "${assets[@]}"; do
    regular "$live/app/$f" || fail "Unexpected file type."
    if [[ $f == index.html ]]; then same_template "$live/app/$f" web/index.html || fail "HTML or host mismatch."
    else cmp -s "$live/app/$f" "web/$f" || fail "Changed file: $f"; fi
  done
}
verify_web() {
  local f
  for f in "${assets[@]}"; do
    fetch "/web/vig-mobile/$f" -f | cmp -s - "$live/app/$f" || fail "Could not verify $f."
  done
  if ! absent "$auto"; then
    fetch /web/ -f -A 'Mozilla/5.0 (Android) Mobile' -H 'Accept: text/html' |
      cmp -s - "$live/app/index.html" || fail "Mobile entry check failed."
  fi
}
preflight() {
  local target
  for target in "$live" "$map" "$site" "$auto" /srv/www/vig-mobile "$conf"/{upstreams,locations}.d/vig-mobile.conf; do
    absent "$target" || fail "Installation target already occupied."
  done
  grep -Fq 'include /usr/share/grommunio-common/nginx.conf;' "$entry" &&
    grep -Fq 'include /etc/grommunio-common/nginx/upstreams.d/*.conf;' "$common/nginx.conf" &&
    grep -Fq 'include /etc/grommunio-common/nginx/locations.d/*.conf;' "$common/nginx.conf" &&
    regular "$common/nginx/security.conf" || fail "Unsupported Nginx layout. Use render for manual staging."
  inactive || fail "Mobile path already used or local HTTPS unavailable."
}
disable() {
  directory "$live" && regular "$live/host" && [[ $(<"$live/host") == "$host" ]] || fail "Host mismatch."
  if ! absent "$live/enabled"; then
    regular "$live/enabled" && [[ ! -s $live/enabled ]] || fail "Unrecognised activation file."
    unlink "$live/enabled"
  fi
}
enable() {
  absent "$live/enabled" && inactive || fail "Mobile path is already active or occupied."
  (set -C; umask 022; : > "$live/enabled")
  enabled_here=1
  verify_web
}
# Never overwrite another include. Keep a second link until the checks succeed.
declare -a created=() removed=() saved=()
reloading=0 new_app=0 enabled_here=0
publish() {
  local src=$1 dest=$2 temp
  temp=$(mktemp "$dest.pending.XXXXXXXX")
  render_file "$src" > "$temp"
  chmod 644 "$temp"
  ln -T "$temp" "$dest"
  created+=("$dest")
  saved+=("$temp")
}
withdraw() {
  local dest=$1 temp
  temp=$(mktemp "$dest.off.XXXXXXXX")
  mv -T "$dest" "$temp"
  removed+=("$dest")
  saved+=("$temp")
}
archive() {
  local dir
  dir=$(mktemp -d "$live.off.XXXXXXXX")
  mv -T "$live" "$dir/installation"
  printf 'Previous files kept in %s\n' "$dir"
}
undo() {
  trap - EXIT INT TERM HUP
  set +e
  if ((enabled_here)); then disable; fi
  local i
  for i in "${!created[@]}"; do
    if regular "${created[i]}" && [[ ${created[i]} -ef ${saved[i]} ]]; then unlink "${created[i]}"; fi
  done
  for i in "${!removed[@]}"; do
    if absent "${removed[i]}"; then ln -T "${saved[i]}" "${removed[i]}"; fi
  done
  if ((reloading)); then
    nginx -t -q >/dev/null 2>&1 && systemctl reload nginx || echo "Check Nginx manually." >&2
  fi
  if ((new_app)); then archive; fi
  fail "Action interrupted. Check the mobile route and desktop before continuing."
}
main() {
  [[ $# == 2 ]] || fail "Usage: bash setup.sh render|check|install|automatic|direct|disable|enable|remove mail.example.org"
  local action=$1 output=$PWD/rendered f before
  host=$2
  valid_host "$host" || fail "Use a lowercase DNS hostname without protocol, port or path."
  cd -- "$(dirname -- "$0")"
  case $action in
    render) verify_package; render "$output"; echo "Prepared $output only."; return ;;
    check|install|automatic|direct|disable|enable|remove) ;;
    *) fail "Unknown action." ;;
  esac
  (( EUID == 0 )) || fail "Root required for server actions."
  [[ $(stat -c '%u:%a' .) == 0:700 ]] || fail "Use a private root-owned directory (0700)."
  for f in /srv/www "$conf"/{upstreams,locations}.d; do
    directory "$f" && [[ $(stat -c %u "$f") == 0 && $(stat -c %a "$f") =~ ^[0-7]?[0-7][0145][0145]$ ]] ||
      fail "Require root-controlled, non-writable deployment directories."
  done
  exec 9<"$conf/locations.d"
  flock -n 9 || fail "Another installer is active."
  # Emergency stop must work with a broken package or stopped web service.
  if [[ $action == disable ]]; then disable; echo "Disabled."; return; fi
  verify_package
  systemctl is-active --quiet nginx || fail "Nginx is inactive."
  nginx_check
  if [[ $action == check || $action == install ]]; then preflight; else verify_live; fi
  before=$(baseline) || fail "Cannot verify the desktop stylesheet over local HTTPS."
  if [[ $action == check ]]; then echo "Checks passed. No changes."; return; fi
  trap undo EXIT
  trap 'exit 1' HUP INT TERM
  case $action in
    install)
      mkdir -m 755 "$live"
      new_app=1
      mkdir -m 755 "$live/app"
      printf '%s\n' "$host" >"$live/host"
      render_file web/index.html >"$live/app/index.html"
      chmod 644 "$live/app/index.html"
      for f in "${assets[@]}"; do
        if [[ $f != index.html ]]; then install -m 644 "web/$f" "$live/app/$f"; fi
      done
      publish nginx/devices.conf "$map"
      publish nginx/site.conf "$site"
      verify_live
      reloading=1
      reload
      enable ;;
    enable) enable ;;
    automatic)
      regular "$live/enabled" && absent "$auto" || fail "Enable the direct route first or check existing routing."
      verify_web
      publish nginx/automatic.conf "$auto"
      reloading=1
      reload
      verify_web ;;
    direct)
      regular "$auto" || fail "Automatic route not installed."
      withdraw "$auto"
      reloading=1
      reload ;;
    remove)
      disable
      if regular "$auto"; then withdraw "$auto"; fi
      withdraw "$site"
      withdraw "$map"
      reloading=1
      reload
      inactive || fail "Unexpected mobile response after removal." ;;
  esac
  [[ $(baseline) == "$before" ]] && systemctl is-active --quiet nginx || fail "Desktop check failed."
  if [[ $action == remove ]]; then archive; fi
  trap - EXIT INT TERM HUP
  for f in "${saved[@]}"; do unlink "$f"; done
  echo "Completed: $action. Check desktop and mobile in separate browsers."
}
main "$@"
