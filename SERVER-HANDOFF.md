# Shared server handoff — read ALL of this before touching the server

Verified read-only on 2026-10-02. Contains no secrets by design; never add any.

## Golden rule
This server is **shared and live**. Two projects already run here. Add YOUR project without affecting them. If you cannot prove a command only affects your own resources, **stop and ask the user** (the server owner).

## Server
| | |
|---|---|
| Address | `145.223.22.72` (hostname `srv2009485`) |
| OS | Ubuntu 26.04.1 LTS, kernel 7.0.0-34 |
| Capacity | 2 vCPU, 7.7 GB RAM (~5.4 GB free), 96 GB disk (21% used) — shared with live apps |
| Runtimes | Node v20.20.2, npm 10.8.2 (global, shared — do not upgrade), nginx 1.28.3, PostgreSQL 18.6, Redis, pm2 7.0.4, certbot 4.0.0, openssl 3.5.5. **No docker.** |
| Firewall | `ufw` is **inactive** — anything bound to `0.0.0.0` / `*` is reachable from the internet |
| Scheduled jobs | root crontab empty; `certbot.timer` renews certificates; `unattended-upgrades` and `monarx-agent` (security scanner) run |

**Outbound address:** the host has IPv4 `145.223.22.72` and a working IPv6 address (`2a02:4780:12:de99::1`). Node 20's `fetch` and `WebSocket` prefer IPv6 for hosts that publish AAAA records, so a third party that whitelists by IP sees the IPv6 address for those hosts unless the app sets `dns.setDefaultResultOrder('ipv4first')` (what the `arbitary` API does since 2026-10-10). Check which address your calls leave from before giving anyone an IP to whitelist.

Node 20 has **no global `WebSocket`**: use `node --experimental-websocket` (pm2 `node_args`) or the `ws` package.

## Access
- SSH as `root`, port 22. **Use your own key.** The user must append your public key to `/root/.ssh/authorized_keys` (append with `>>`, never overwrite). Never ask for, copy or use another project's private key.
- Test: `ssh -i <your-key> -o IdentitiesOnly=yes -o BatchMode=yes root@145.223.22.72`
- Everything (including the other projects' pm2 apps) runs as root. Ask the user whether a dedicated non-root user for your project is wanted.
- Do not remove existing keys from `authorized_keys`.

## Already here — NOT yours, do not touch
| Project | Resources |
|---|---|
| **spacejam** | pm2 `spacejam-web` (Next.js, :3000), `spacejam-api` (Node, :4000); code under `/home/ubuntu/spacejam`; nginx site `spacejam` (`admin.spacejam.in`); cert `admin.spacejam.in` |
| **arb-monitor** | pm2 `arb-monitor-api` (127.0.0.1:3100), `arb-monitor-ui` (127.0.0.1:3101), SSE listener 127.0.0.1:3102; `/opt/arb-monitor/`; nginx site `arbitary-vedpragya` (`arbitary.vedpragya.com`) and `/etc/nginx/conf.d/arb-monitor-limits.conf` (zones `arb_monitor_req`, `arb_monitor_conn`); cert `arbitary.vedpragya.com`; PostgreSQL DB + role `arb_monitor`; logs `/var/log/nginx/arb-monitor.*.log` |

Shared infrastructure — **use it, never reconfigure it:** nginx, PostgreSQL (127.0.0.1:5432), Redis (127.0.0.1:6379), pm2 (one daemon for everyone), certbot + its timer.

## Ports
- In use: 22, 53 (local), 80, 443, 3000, 3100, 3101, 3102, 4000, 5432, 6379, 65529.
- **Take ports from 3200–3299** and re-check with `ss -tlnp` first. Bind to `127.0.0.1` and publish only through nginx.
- FYI for the owner: spacejam's `:3000` and `:4000` listen on all interfaces and answer directly from the internet (verified), bypassing nginx. Not yours to change — tell the user.

## Everything of yours must be uniquely namespaced
Directory `/opt/<project>/` · pm2 apps `<project>-*` · your own nginx file `/etc/nginx/sites-available/<name>` + symlink in `sites-enabled` · unique `upstream` names and unique `limit_req_zone` / `limit_conn_zone` names (zones are global in nginx's http context — prefix them) · DB and role `<project>` · logs `/var/log/nginx/<project>.*.log` · one certbot lineage per domain.

## Deploying an app (the pattern that works here)
1. Build off-server if you can (2 vCPU / 7.7 GB shared). Ship a tarball, extract into `/opt/<project>/`, install dependencies there only (`npm ci --omit=dev`). Never `npm i -g`, `apt upgrade`, `apt dist-upgrade`.
2. Describe processes in `/opt/<project>/ecosystem.config.js`; start with `pm2 start <file> --only <name>`. **Always name your app.** Never `pm2 restart|stop|delete|kill|flush all`, `pkill node`, `killall node`.
3. `pm2 save` rewrites the single dump that resurrects **every** app after a reboot — ask the user before running it.
4. Next.js: `output: 'standalone'`, run with `HOSTNAME=127.0.0.1 PORT=<yours>`.

## Domain, TLS, nginx (the pattern that works here)
1. DNS A record for the domain must already point to `145.223.22.72` (`getent hosts <domain>`).
2. Create **only your own** nginx file. First a port-80 block containing `location /.well-known/acme-challenge/ { root /var/www/html; }` plus a redirect to https. Run `nginx -t`; only if OK, `systemctl reload nginx` (**reload, never restart**).
3. `certbot certonly --webroot -w /var/www/html -d <domain> --non-interactive --agree-tos` (not `certbot --nginx`, which edits config). The server already has a Let's Encrypt account; renewal is automatic.
4. Add the 443 block (cert paths `/etc/letsencrypt/live/<domain>/`), `nginx -t`, reload.
5. Before and after every reload, confirm the neighbours are unchanged:
   `curl -sk -o /dev/null -w '%{http_code}\n' --resolve admin.spacejam.in:443:127.0.0.1 https://admin.spacejam.in/` → `307`
   `curl -sk -o /dev/null -w '%{http_code}\n' --resolve arbitary.vedpragya.com:443:127.0.0.1 https://arbitary.vedpragya.com/` → `200`
6. If `nginx -t` fails: restore your file and do not reload. Never edit `/etc/nginx/nginx.conf`, other sites' files, or the default site.
7. SSE/streaming apps: `proxy_buffering off` and a long `proxy_read_timeout`. WebSockets need the `Upgrade` headers.
8. Add per-IP `limit_req` / `limit_conn` (in your own `conf.d` file, uniquely named zones) for any publicly reachable site so anonymous load cannot starve the others.
9. Do not expose an app that has no authentication of its own unless the owner explicitly decides so.

## PostgreSQL and Redis (shared)
- Creating a database or role needs the `postgres` superuser — a shared-resource action. **Ask the user first.** Then create only `CREATE ROLE <project> LOGIN PASSWORD '<random>'; CREATE DATABASE <project> OWNER <project>;`. Never touch, list data from, or alter other databases/roles; never edit `pg_hba.conf` or `postgresql.conf`. Keep `DATABASE_URL` in `/opt/<project>/.env`.
- Redis is one shared instance with no per-project isolation: ask the user, use your own key prefix `<project>:` (or a dedicated DB index). Never `FLUSHALL`, `FLUSHDB`, `KEYS *`.

## Secrets
Never put secrets in a repo, chat, log or this file. Env files: `chmod 600`, root-owned. When inspecting an env file, print variable **names or lengths only**. Env files edited on Windows may have CRLF line endings: shell `source` leaves a stray `\r` in values; `dotenv` copes.

## First, read-only (record a baseline)
```
ss -tlnp ; pm2 list ; systemctl list-units --type=service --state=running
ls /opt /etc/nginx/sites-enabled /etc/nginx/conf.d ; df -h / ; free -h
```
Write down the other apps' pm2 pids and restart counts and the two nginx status codes above. When you finish, verify they are unchanged.

## Never do (examples)
pm2 `all` forms or `pm2 flush` · `killall`/`pkill node` · `systemctl restart nginx|postgresql|redis-server` · `ufw enable|reset` (changes reachability for everyone — ask) · editing `nginx.conf`, other projects' nginx files, crontab, `sshd_config`, Postgres configs · `rm -rf` outside `/opt/<your-project>/` · reading or modifying other projects' directories (e.g. `/home/ubuntu/spacejam`) beyond what recon requires.

## When unsure
Ask the user. A short question costs nothing; an outage on a shared server affects every project.
