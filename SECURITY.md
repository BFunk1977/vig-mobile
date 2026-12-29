# Security and privacy

Use a test system and disposable mailboxes first. This beta can send messages, change mailbox settings and move or delete items using the current user's permissions. It shares the grommunio origin, so treat its files as privileged code. Protect the release and the server configuration from unauthorised writes. Keep a restorable backup. Check for third-party proxy caches on `/web/` before enabling device selection. Do not share cached HTML between devices or users.

The online client uses relative HTTPS paths on the configured host. The server handles authentication. The app submits a native form, with optional username storage and password-manager-assisted sign-in on installed private devices. Leave both disabled on shared devices. Explicit sign-out affects the shared session. Reopening a closed window does not sign out. Clear site data before handing over a device.

Device preferences use local storage. Mail and calendar responses are kept in bounded memory for the active page. Static, versioned CSS and JS may be cached for 30 days. Remote images need confirmation and can disclose network information to their hosts. Never put configuration, credentials or mailbox data in the source tree. Only files listed in `source.json` go into the publicly downloadable source archive. Inspect it before deployment.

Report sensitive issues privately to the operator or the repository maintainer using a private security advisory if available. Do not post passwords, session identifiers, real mail, raw requests, private hosting details or unredacted screenshots. For issues in the upstream server, follow [grommunio's reporting process](https://grommunio.com/security/).
