# VIG Mobile Community Edition

[English](README.md) · [Sicherheit](SECURITY.md) · [Drittanbieter](NOTICE.md) · [Mitmachen](CONTRIBUTING.md)

Eine eigenständige mobile Weboberfläche für bestehende grommunio-Postfächer. Die App ist ein unabhängiges Community-Projekt. Die Bedienoberfläche ist deutsch.

**Beta 0.1.0-beta.3** orientiert sich an grommunio Web 5.3.99.g24b093d81. Bitte zuerst mit Testkonten auf einem separaten Testsystem ausprobieren. Die Onlineversion kann echte Nachrichten versenden, verschieben und löschen. Nach jedem grommunio-Update die Kompatibilität erneut prüfen.

## Neu in Beta 3

- Ausgeblendete Kalender und ihre Reihenfolge bleiben im selben Browserprofil auch nach einer erneuten Anmeldung erhalten, wenn das Postfach wiedererkannt wird. Bei bereits geänderten Kennungen kann einmaliges erneutes Ausblenden nötig sein.
- Bei einer unterbrochenen Anmeldebestätigung prüft die installierte Web-App die Sitzung erneut. Sie sendet die Anmeldung dabei kein zweites Mal. Das automatische Ausfüllen übernimmt der Passwortmanager.
- Unter **Einstellungen → Darstellung** stehen Hell, Dunkel und Wie auf dem Gerät zur Wahl. Die Akzentfarbe lässt sich unabhängig davon ändern. Das Seitenmenü zeigt die Beta-Nummer.

## Ohne Server ausprobieren

Die Datei `vig-mobile-community-0.1.0-beta.3-demo.html` im Browser öffnen. Die Beispielpostfächer, Termine und Kontakte sind erfunden. Die Demo enthält keine Anmeldung und versendet keine Nachrichten. Beim Neuladen werden die Beispieldaten zurückgesetzt. Darstellungswünsche können im Browser gespeichert bleiben. Aus dem Quellcode erzeugt `node scripts/preview.js` die lokale Vorschau unter `preview/VIG-Mobile.html`.

## Funktionen und Grenzen

- E-Mail mit freigegebenen Ordnern, Favoriten, Wischgesten, Anhängen, HTML-Ansicht und ordnerübergreifender Suche
- Verfassen mit Empfängervorschlägen, Anhängen, Signaturen und Entwürfen sowie Abwesenheitsassistent
- Adressbuch und Kalender mit farbigen Kategorien, Monatsansicht, Woche, Agenda und sortierbaren Kalendern
- Installation über den Browser und optional automatische Mobilansicht für Smartphones und Tablets

Die Anmeldung und die Berechtigungen liegen bei grommunio. Einige Einstellungen werden mit dem Desktop geteilt, andere bleiben auf dem Gerät. Serien, Besprechungseinladungen und bestimmte Entwürfe lassen sich nur eingeschränkt bearbeiten. Der formatierte Editor benötigt TinyMCE vom vorhandenen Server. Die optionale Erweiterung zum Schreiben einzelner Posteingangsregeln ist nicht enthalten. Es gibt keine Push-Nachrichten und keinen Offlinezugriff auf echte Post. Beim automatischen Anmelden kann der Browser eine Bestätigung verlangen.

## Testinstallation

Die Installationshilfe unterstützt einen Hostnamen in Kleinbuchstaben, HTTPS auf Port 443 und den Pfad `/web/`. Voraussetzungen sind ein lokaler Nginx mit TLS, systemd, Bash, GNU coreutils, flock und curl. Das Zertifikat muss bei lokaler Verbindung über 127.0.0.1 zum Hostnamen passen. Bei vorgeschalteter TLS-Terminierung die Konfiguration gesondert prüfen. Vorher eine wiederherstellbare Sicherung und die Einbindung der Serverregeln prüfen.

Diese Verzeichnisse müssen root gehören und dürfen für Gruppe oder andere Benutzer nicht beschreibbar sein.

- `/srv/www`
- `/etc/grommunio-common/nginx/upstreams.d` im HTTP-Bereich
- `/etc/grommunio-common/nginx/locations.d` im HTTPS-Server

Die Vorprüfung erwartet die übliche grommunio-Einbindung, die gemeinsame Sicherheitskonfiguration, einen freien Mobilpfad und das Desktop-Stylesheet unter `/web/client/resources/css/grommunio.css`. Bei Abweichungen die erzeugten Dateien manuell auf einem Testsystem prüfen.

### 1. Paket und Einstellungen lokal prüfen

Die SHA-256-Prüfsumme vor dem Entpacken mit der separat bezogenen Prüfsumme der Ausgabe vergleichen. Die Prüfsumme allein bestätigt die Herkunft des Pakets nicht. Den Beispielhost in allen Befehlen durch den eigenen Servernamen ersetzen.

```bash
sha256sum vig-mobile-community-0.1.0-beta.3.tar.gz
```

Erst nach erfolgreichem Vergleich als normaler Benutzer ausführen.

```bash
mkdir -m 700 review &&
tar -xzf vig-mobile-community-0.1.0-beta.3.tar.gz -C review &&
bash review/setup.sh render mail.example.org
```

Das erzeugt ausschließlich `rendered/web/` und `rendered/nginx/` im Arbeitsordner. Die Dateien vor der Installation prüfen. Niemals das ganze Paket, das Repository oder die Installationshilfe in ein Webverzeichnis kopieren.

### 2. Getrennte Mobiladresse einrichten

Auf dem Testserver als root das geprüfte Archiv in einen frischen privaten Ordner entpacken. Diesen Ordner für den Rückweg aufbewahren. Node.js wird auf dem Server nicht benötigt.

```bash
work=$(mktemp -d /root/vig-community.XXXXXXXX) &&
tar -xzf vig-mobile-community-0.1.0-beta.3.tar.gz -C "$work" &&
cd "$work" && bash setup.sh check mail.example.org
```

Nach erfolgreicher Vorprüfung und Freigabe den nächsten Befehl einzeln ausführen.

```bash
bash setup.sh install mail.example.org
```

Die Hilfe installiert die Webdateien unter `/srv/www/vig-mobile-community/app/`, ergänzt je eine eigene Datei `vig-mobile-community.conf` in beiden Nginx-Verzeichnissen, prüft die Konfiguration und lädt Nginx neu. Die Originaldateien von grommunio bleiben erhalten.

Unter `https://mail.example.org/web/vig-mobile/` mit einem Testkonto Anmeldung, Berechtigungen und Abmeldung prüfen. Am PC die bisherige Ansicht unter `/web/` und `/web/index.php` prüfen. Die Abmeldung betrifft auch andere Tabs derselben Sitzung. Auf gemeinsam genutzten Geräten Benutzernamen und automatische Anmeldung deaktiviert lassen. Externe Bilder können beim Nachladen die Netzwerkadresse offenlegen.

### 3. Optional Geräte automatisch erkennen

Vorgeschaltete Zwischenspeicher dürfen die Startseite unter `/web/` nicht zwischen Benutzern oder Gerätetypen teilen. Erst nach allen Tests bei Bedarf separat freischalten.

```bash
bash setup.sh automatic mail.example.org
```

Die zusätzliche Datei `vig-mobile-community-auto.conf` schaltet normale HTML-Aufrufe von `/web/` für erkannte Smartphones und Tablets um. Desktop, PHP, POST und Adressen mit Parametern behalten die bisherige Verarbeitung. Manche iPads melden sich als Mac. Dann den direkten Mobilpfad öffnen und dort die bevorzugte Ansicht wählen. Das Cookie `vig_layout` merkt die Ansicht für bis zu 90 Tage. Die installierte App startet über den direkten Mobilpfad. Beide Geräteklassen nach dem Neuladen prüfen.

### 4. Rückweg und Updates

Im aufgehobenen Arbeitsordner je nach Bedarf **eine** der folgenden Aktionen mit dem ursprünglichen Hostnamen auswählen.

| Befehl mit Beispielhost | Wirkung |
| --- | --- |
| `bash setup.sh direct mail.example.org` | Automatische Umschaltung entfernen, Nginx neu laden und den Mobilpfad behalten. |
| `bash setup.sh disable mail.example.org` | Neue mobile Aufrufe ohne Neuladen von Nginx abschalten. Bereits geöffnete Seiten neu laden. |
| `bash setup.sh enable mail.example.org` | Vorherigen Modus prüfen und wieder einschalten. |
| `bash setup.sh remove mail.example.org` | Mobilansicht abschalten, zugehörige Regeln entfernen, Nginx neu laden und die App getrennt archivieren. |

Ein Rückbau macht Mailaktionen nicht rückgängig. Bei Fehlern beide Adressen und die Nginx-Konfiguration prüfen. Bei fremden oder veränderten Dateien bricht die Hilfe ab. Für ein Beta-Update das neue Paket separat testen, die bisherige Ausgabe mit der bisherigen Hilfe entfernen und anschließend das neue Paket installieren. Das alte Paket für die Wiederherstellung behalten.

## Entwicklung

Unter Linux als normaler Benutzer mit Node.js ab Version 22, npm und GNU tar ausführen. Die Servertests nutzen einen privaten Unix-Socket, Nginx und simulierte Dienstbefehle. Die Browsertests benötigen Chromium und pdftotext. Für einen abweichenden Nginx-Pfad `NGINX_PATH` setzen.

```bash
npm ci --ignore-scripts
npm test
npm run build
npm run test:setup
CHROMIUM_PATH=/usr/bin/chromium npm run test:browser
```

Unter `dist/` entstehen Serverpaket, Offline-Demo und Prüfsummen. Der Quellcode ist in der Anmeldung und in den Einstellungen verlinkt. Das Quellarchiv enthält die in `source.json` aufgeführten Dateien vor der Anpassung an die jeweilige Domain. Bei Änderungen den passenden Quellcode neu bauen und zugänglich halten. Keine Geheimnisse, Postfachdaten oder privaten Konfigurationen in den Quellbaum aufnehmen.

Die Community-Ausgabe steht unter der [GNU Affero General Public License](LICENSE), Version 3 oder später, ohne Gewährleistung.
