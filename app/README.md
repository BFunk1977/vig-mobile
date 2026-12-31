# VIG Mobile Community Edition

[Deutsch](README.de.md) · [Security](SECURITY.md) · [Third-party notices](NOTICE.md) · [Contributing](CONTRIBUTING.md)

A touch-friendly web client for existing grommunio Web installations. Independent community project. The interface is currently in German. Documentation is available in English and German.

**0.1.0-beta.3** targets the grommunio Web 5.3.99.g24b093d81 interface. Test with disposable accounts on an isolated server. The online client performs real mailbox operations. Check compatibility after every server update.

## New in Beta 3

- Hidden calendars and their order persist in the same browser profile across sign-ins when the mailbox can be identified. If identifiers have already changed, you may need to hide a calendar once more.
- If the connection drops during sign-in confirmation, the installed web app checks session status again without submitting the form twice. Autofill still depends on the password manager.
- Choose light, dark or system mode under **Einstellungen → Darstellung**. The accent colour is independent of this choice. The side menu shows the beta number.

## Try it without a server

Open `vig-mobile-community-0.1.0-beta.3-demo.html` in a browser. The demo has fictional accounts, mail, calendar and contacts. It has no login or mail transport. Reloading resets sample records. Local display preferences may persist. In a source checkout, run `node scripts/preview.js` and open `preview/VIG-Mobile.html`.

## What to try

- Mail, shared folders, favourites, swipe actions, attachment downloads, HTML display and search across folders.
- Composing, contact suggestions, attachments, signatures, drafts and out-of-office replies.
- Contacts, calendar categories, month, week and agenda views, calendar ordering and visibility.
- Direct access from a phone or tablet, installation from the browser and optional mobile routing at the same web address.

The app uses the existing session and same-origin endpoints. Some settings are shared with the desktop, others belong to the device. Existing server permissions apply. Shared calendars need the appropriate permissions. Meeting invitations, recurring events and some draft types have editing restrictions. Rich editing also needs the server's TinyMCE resources. The optional server plugin for writing individual inbox rules is not distributed. There is no push service or offline access to real mail. Browser autofill may require user interaction.

## Server package

Use an isolated **test server** first. The supplied installer targets one lowercase DNS host on HTTPS port 443, grommunio at `/web/`, Nginx with TLS termination on the local server, systemd, Bash, GNU coreutils, flock and curl. Local HTTPS on 127.0.0.1 must validate the host certificate. A reverse proxy with separate TLS termination needs manual review. Keep an up-to-date restorable backup and check the existing include order. The setup expects these directories to exist, be owned by root and not be group/world writable.

- `/srv/www`
- `/etc/grommunio-common/nginx/upstreams.d` in the HTTP context
- `/etc/grommunio-common/nginx/locations.d` in the HTTPS server context

The helper also checks the standard grommunio include, shared security configuration, free mobile paths, and the desktop stylesheet at `/web/client/resources/css/grommunio.css`. Check the packaged files and [security notes](SECURITY.md) before installation. Verify the archive digest against the independently obtained release checksum. An unsigned checksum detects corruption, it cannot authenticate a publisher.

In the release directory run these commands with an example host replaced by your own. The first step is unprivileged and only renders files into a new local directory. Do not copy the repository or the package root into a document root.

```bash
pkg=vig-mobile-community-0.1.0-beta.3.tar.gz
sha256sum "$pkg"
```

Stop and compare the checksum before extracting or running anything. Only continue if the values match.

```bash
mkdir -m 700 review && tar -xzf "$pkg" -C review &&
bash review/setup.sh render mail.example.org
```

Review `rendered/web/` and `rendered/nginx/`. For a managed test installation, extract the verified archive again as root into a fresh private directory. Keep this directory and the archive outside web roots for recovery. No Node.js is needed on the server.

```bash
pkg=vig-mobile-community-0.1.0-beta.3.tar.gz
work=$(mktemp -d /root/vig-community.XXXXXXXX) &&
tar -xzf "$pkg" -C "$work" && cd "$work" &&
bash setup.sh check mail.example.org
```

After a successful check and approval, install the separate link. This writes the static client to `/srv/www/vig-mobile-community/app/`, adds two dedicated `vig-mobile-community.conf` includes, validates the configuration and reloads Nginx. No packaged grommunio Web files are replaced.

```bash
bash setup.sh install mail.example.org
```

Open `https://mail.example.org/web/vig-mobile/`. Verify sign-in, permissions, logout and normal desktop access to `/web/` and `/web/index.php`. Confirm that proxies do not cache `/web/` across users or device classes. Only after these tests, if desired, run the following separately.

```bash
bash setup.sh automatic mail.example.org
```

An additional `vig-mobile-community-auto.conf` now selects the mobile page for recognised phone/tablet HTML navigations to exactly `/web/`. Desktop, query, POST and API requests retain their normal handling. Some iPads identify as Macs. For these use the direct link and select the mobile preference. The `vig_layout` cookie is a display preference for up to 90 days. The installed app starts under the direct path. Check both device classes after the reload.

### Recovery

Choose **one** action in the retained directory. Supply the original host. Never run these as a sequence.

| Command with example host | Effect |
| --- | --- |
| `bash setup.sh direct mail.example.org` | Remove the automatic hook and reload Nginx. Keep the mobile link. |
| `bash setup.sh disable mail.example.org` | Stop new mobile requests using the activation file, without reloading. Reload open pages. |
| `bash setup.sh enable mail.example.org` | Verify and re-enable the previous mode. |
| `bash setup.sh remove mail.example.org` | Disable, remove matching includes, reload and archive the client in a private sibling directory. |

Reverting the UI does not undo mailbox actions. On errors verify the Nginx configuration and both entry points. Unknown or modified files cause setup to stop. For a beta upgrade, first test the next package elsewhere, remove the old version with its original helper, then install the new one. Retain the old archive for rollback.

## Build and test

Use Linux with Node.js 22 or newer, npm and GNU tar. Run as a non-root user. The setup tests use a private Unix socket, Nginx and simulated service commands. Browser tests use Playwright Core, Chromium and pdftotext. Set `NGINX_PATH` when Nginx is not at `/usr/sbin/nginx`.

```bash
npm ci --ignore-scripts
npm test
npm run build
npm run test:setup
CHROMIUM_PATH=/usr/bin/chromium npm run test:browser
```

The build produces a server archive, demo and SHA-256 list in `dist/`. The source archives linked from login and settings contain exactly the public inputs listed in `source.json`, before host configuration. Preserve those links and rebuild the source offer when distributing changes. Keep local secrets and deployments outside the source tree. See the [GNU Affero General Public License](LICENSE), version 3 or later. This beta comes without warranty.
