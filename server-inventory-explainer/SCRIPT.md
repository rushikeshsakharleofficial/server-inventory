# ServerInventory: full workflow explainer (long cut, ~6 min)

Voice: Gemini Audio Studio, narrator "Charon", English.
Expression cues are Gemini TTS inline tags in [square brackets]: [calm] [curious] [excited] [upbeat] [serious] [softly] [whispering] [warmly] [confidently] [slowly] [sighs] [short pause] [long pause].
Letters are spelled out for TTS (A P I, C I D R, S S H); on screen they appear normally.
On screen: Dark Tech Keynote style, provider logos taken from the repo (`frontend/public/providers/`).

## 1. Hook (0:00)  - screen: a lone cursor, four questions typed one by one
[calm, low] Where is that server? [short pause] Which cloud is it on? [short pause] Which account owns it? [slowly] And which I P address does it answer to?

## 2. The problem (0:12)  - screen: eight logos (AWS, Google Cloud, Azure, DigitalOcean, Linode, OVH, Nutanix, Cloudflare) scatter, notifications pile up
Your infrastructure lives in eight different places. [sighs] Eight consoles. Eight logins. Eight ways to name the same thing. [short pause] Spreadsheets drift. Wikis go stale. And paid inventory tools ask you to hand over your credentials and your topology. [serious] That is the part that should worry you.

## 3. The answer (0:32)  - screen: scattered tiles snap into one grid, title "ServerInventory"
[confidently] ServerInventory is a self-hosted, multi-cloud inventory and operations console. [short pause] Servers, databases, Kubernetes clusters, block and object storage, and D N S records, from every provider, in one dashboard. [warmly] Open source, M I T licensed, running on infrastructure you control.

## 4. Architecture (0:52)  - screen: plan view, five boxes and arrows
Here is how it fits together. [curious] A React front end talks to a FastAPI back end over REST, with a J W T on every request. A WebSocket carries live sync progress back. The back end stores everything in PostgreSQL sixteen, and an APScheduler worker runs your cron jobs. [short pause] Outward, it calls cloud provider A P Is, and reaches on-prem machines over S S H. No agents installed anywhere.

## 5. Install (1:22)  - screen: terminal, three containers turn green
[upbeat] Getting started takes minutes. Clone the repo, copy the example environment file, and set four secrets: the database password, the J W T signing key, the credential encryption key, and the A P I key pepper. [short pause] Then run docker compose up. Postgres, the back end, and the front end start together. [softly] The back end refuses to boot in production with a weak signing key. On purpose.

## 6. First run (1:50)  - screen: /setup page, wizard, then login
Open the browser, and you land on the setup wizard. [short pause] Choose a username and a password, and the first administrator exists. [warmly] There are no default credentials, and the moment that account is created, the setup page locks itself, permanently. The A P I even answers with a four-oh-nine if anyone tries again.

## 7. Credentials (2:15)  - screen: Cloud Providers form, logos light up one by one, a lock icon
Now connect your clouds. [excited] Add a credential for A W S, Google Cloud, Azure, Digital Ocean, Linode, O V H, Contabo or Nutanix. Each provider asks for exactly the fields it needs: access keys, a service account file, a subscription I D, or an A P I token. [short pause] D N S providers like Cloudflare are kept separate, so a D N S token never sits next to a compute key. [softly] Every secret is encrypted at rest with a Fernet key that lives outside the database. A database dump alone reveals nothing.

## 8. Sync (2:52)  - screen: sync page, progress ring, batches streaming, tiles flying into rows by type
Then press sync. [excited] The back end calls each provider and pulls servers, managed databases, Kubernetes clusters, block storage, object stores and D N S records. [short pause] Progress streams live over the WebSocket, batch by batch, and every log line names the account it came from. [curious] Need to stop a long run? One call to sync stop. [confidently] Failures are surfaced, partial results are kept, and a retry handles database deadlocks for you.

## 9. Scheduling (3:25)  - screen: calendar picker, cron field, run-now button
Inventory is only useful when it is fresh. [short pause] The built-in scheduler runs sync jobs on a calendar and time picker, or a raw cron expression. Run one now, disable it, or delete it. [softly] D N S records refresh on the same schedule.

## 10. On-prem discovery (3:42)  - screen: CIDR grid scanning, dots light, three NICs merge into one record
What about machines no cloud knows about? [curious] Give it a C I D R range and a saved S S H credential. It scans the range, signs in, collects host facts, and registers every live host. [short pause] A server with three network cards would normally show up three times. [confidently] Here it is matched, in order, by machine I D, hardware U U I D, S S H host key fingerprint, and finally hostname plus M A C. One server, one record. [softly] Host keys are pinned, and a changed key is rejected.

## 11. Explore (4:20)  - screen: servers table, filters, IP inventory, server detail, resource map with deep links
Now the payoff. [upbeat] Search and filter every server across every provider. See each interface and I P address, public or private. Open a server, and its resource map shows the V P C, security groups, network interfaces, firewalls, load balancers and attached disks. [short pause] Click any node to jump straight to it. Nutanix machines show their N I Cs with subnet and connection state. Group servers however your team thinks, and watch the dashboard and stats pages roll it all up.

## 12. Access control (4:58)  - screen: permission matrix, MFA code, audit log scrolling
Not everyone should see everything. [serious] Permissions are set per user and per group, across every feature and every action, and a super admin is computed live. Sign in with a J W T, add T O T P two-factor, or connect L D A P. [short pause] Every change to settings, credentials, syncs and discovery lands in the event log. [softly] Upload your own logo, and even the login page wears your brand.

## 13. Automation and Claude (5:25)  - screen: API key created, then a chat window asks a question and answers
Prefer to automate? Create an A P I key under Access. It carries your permissions at creation, and every request re-checks them, so removing a permission from the owner narrows every key at once. [short pause] The public A P I covers servers, I Ps, databases, Kubernetes, storage, discovery, sync and resource maps. [excited] And the bundled M C P server lets Claude use it directly. [long pause] [whispering] What servers do I have on A W S? [short pause] [warmly] And it simply answers.

## 14. Close (6:00)  - screen: single tile lit in the accent on an empty grid, then dark
[calm] One dashboard. Every cloud. Every host. [short pause] [warmly, with a smile] Your servers, your data, your server. [slowly] ServerInventory.
