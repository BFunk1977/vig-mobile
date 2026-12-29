#!/bin/bash
# Non-root only. Replace service calls with fixtures and exercise extracted files.
set -euo pipefail
(( EUID != 0 )) || exit 1
mkdir -p preview
testdir=$(mktemp -d "$PWD/preview/setup.XXXXXXXX")
tar -xzf dist/vig-mobile-community-*.tar.gz -C "$testdir"
cd "$testdir"
reject() { if "$@" >log 2>&1; then echo "Unexpected success: $1 $2"; exit 1; fi; }
sha256sum --strict --check --status SHA256SUMS
reject bash setup.sh install test.invalid
grep -q 'Root required' log
for host in '' localhost -bad.test foo-.test foo..test .bad.org a.com. 127.0.0.1 'fake.invalid;off' 'https://test.invalid' 'a.b/..' 'test.invalid:80' 'test.invalid&' 'test.invalid*' 'a.b|d' 'a.b#c' $'a.b\n'; do
  reject bash setup.sh render "$host"
done
test ! -e rendered
bash setup.sh render mx.sub-domain.invalid
grep -q 'content="mx.sub-domain.invalid"' rendered/web/index.html
grep -q 'mx.sub-domain.invalid 1;' rendered/nginx/devices.conf
reject bash setup.sh render test.invalid
mv web/index.html original
echo altered >web/index.html
mkdir empty
(cd empty && reject bash ../setup.sh render test.invalid && test ! -e rendered)
mv original web/index.html
mkdir -p etc/{upstreams,locations}.d www common/nginx
touch common/nginx/security.conf
echo 'include /usr/share/grommunio-common/nginx.conf;' >entry
printf 'include /etc/grommunio-common/nginx/%s.d/*.conf;\n' upstreams locations >common/nginx.conf
# Keep the original setup.sh covered by the signed-off package checksums.
sed -e 's|^live=.*|live=$PWD/www/vig-mobile-community|' -e 's|^conf=.*|conf=$PWD/etc|' \
  -e 's|^entry=.*|entry=$PWD/entry|' -e 's|^common=.*|common=$PWD/common|' \
  -e 's| /srv/www/vig-mobile | "$PWD/www/vig-mobile" |' \
  -e '/^  (( EUID/d' -e '/^  \[\[ \$(stat /d' -e '/^  for f in \/srv\/www /,/^  done$/d' \
  -e '/^main "\$@"/d' setup.sh >fixture.sh
cat >>fixture.sh <<'MOCK'
nginx() { [[ $* == '-t -q' && ( ! -e bad || ! -e $site ) ]]; }
systemctl() {
  if [[ $* == 'is-active --quiet nginx' ]]; then return 0; fi
  [[ $* == 'reload nginx' ]] || return 1
  echo reload >>reloads
  [[ ! -e reload-fail || ! -e $site ]]
}
sleep() { :; }
curl() {
  [[ $* == *'--resolve test.invalid:443:127.0.0.1'* ]] || return 1
  local url=${!#} path
  path=${url#https://test.invalid}
  case "$path" in
    /web/client/resources/css/grommunio.css)
      if [[ $* == *http_code* ]]; then echo 200
      elif [[ -e changed && -e $site ]]; then echo changed; else echo desktop; fi ;;
    /web/vig-mobile/) if [[ -e $live/enabled || -e occupied ]]; then echo 200; else echo 404; fi ;;
    /web/vig-mobile/*) [[ -e $site && -e $live/enabled ]] && cat "$live/app/${path##*/}" ;;
    /web/) [[ -e $auto && ! -e bad-mobile ]] && cat "$live/app/index.html" ;;
    *) return 1 ;;
  esac
}
main "$@"
MOCK
run() { bash fixture.sh "$1" test.invalid; }
live=www/vig-mobile-community
site=etc/locations.d/vig-mobile-community.conf
map=etc/upstreams.d/vig-mobile-community.conf
auto=etc/locations.d/vig-mobile-community-auto.conf
clean() { [[ ! -e $site && ! -e $auto && ! -e $map && ! -e $live ]]; }
run check
clean
test ! -e reloads
for mark in occupied changed bad reload-fail; do
  touch "$mark"
  reject run install
  clean
  unlink "$mark"
done
ln -s missing "$site"
reject run install
test -L "$site"
unlink "$site"
run install
[[ -f $live/enabled && -f $site && -f $map && ! -e $auto ]]
reject run install
reject bash fixture.sh disable wrong.invalid
test -e "$live/enabled"
touch bad-mobile
reject run automatic
test ! -e "$auto"
unlink bad-mobile
run automatic
test -e "$auto"
run disable
test ! -e "$live/enabled"
run enable
run direct
test ! -e "$auto"
echo foreign >>"$site"
reject run remove
grep -q foreign "$site"
sed 's/__VIG_HOST__/test.invalid/g' nginx/site.conf >"$site"
run automatic
run remove
clean
echo 'OK: validation, rendering, conflicts, rollback, direct, automatic, stop and removal'
