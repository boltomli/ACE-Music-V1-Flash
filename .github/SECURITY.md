# Security

## Reporting a problem

Please report a vulnerability privately: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for it. Include what you ran, what happened and the version (`acemusic --version`).

## Supported versions

Fixes go into the latest release.

## What to know when you run it

- The service binds to the loopback address only and has no accounts or passwords. If you forward its port to other machines, anyone who can reach it can generate, read and delete songs, so put your own access control in front of it. The service refuses requests whose `Host` is not a loopback name (DNS rebinding) and state-changing requests from other sites' pages (cross-site request forgery).
- The install scripts check the downloaded program against its published SHA-256 checksum and write only to the install directory.
- Model files are loaded from the models directory you choose; download them from the official model repository.
