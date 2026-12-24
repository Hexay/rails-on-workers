# Backups

An app's whole state is the SQLite database of its Durable Object: records, uploaded files, queued jobs, sessions and
cache. `tools/backup.sh` works on all of it. `<app>` is `demo` or a name under `apps/`.

| Command | What it does |
|---|---|
| `tools/backup.sh <app> save [file]` | Copies the database into an SQLite file, by default in `backups/` |
| `tools/backup.sh <app> load file` | Replaces the database with such a file |
| `tools/backup.sh <app> rewind '2 hours ago'` | Puts the database back to that time, at most 30 days ago |
| `tools/backup.sh <app> undo bookmark` | Takes back a `load` or `rewind`, with the bookmark it printed |

All but `save` replace what is there, so they ask for the app's name first. `--yes` as the last word skips that.

**A saved file is as secret as the app.** It holds password hashes, sessions and everything users wrote. It is readable
only by you, and git ignores `backups/`. The app's `SECRET_KEY_BASE` is not in it: under a different one everybody has
to sign in again, and columns that Rails encrypted with a key derived from it cannot be read.

## Every day

`tools/backup/daily.sh demo writebook` saves the named apps to `backups/daily/` and keeps the newest 14 files of each
(`KEEP=30` for more). Old files go only after a new one was saved. An app that fails gets a second try ten minutes
later, and the exit status says whether every app was saved. It needs a machine that is logged in to Cloudflare.

As a systemd user timer, in `~/.config/systemd/user/`:

```ini
# rails-backup.service
[Service]
Type=oneshot
ExecStart=/path/to/rails-on-workers/tools/backup/daily.sh demo writebook

# rails-backup.timer
[Timer]
OnCalendar=*-*-* 04:40:00
Persistent=true

[Install]
WantedBy=timers.target
```

Then `systemctl --user enable --now rails-backup.timer`, and `loginctl enable-linger` to run it while you are logged
out. `journalctl --user -u rails-backup` shows how it went.

## After an app was deleted

Rewinding needs the app to exist, as Cloudflare keeps the history with it. A saved file does not: deploy the app again,
then `load`. The schema comes from the file, and if the app has newer migrations, Rails runs them at the next request.

## How it works

- The app has no page for this. The tool deploys a temporary Worker (`src/backup_worker.mjs`) under a random name, which
  answers only to a token made for that run, and deletes it at the end. It reaches the app through a binding, which only
  Workers of the same account can have.
- `src/database_copy.mjs` copies about 1 MiB at a time, so it needs little memory. If the app writes anything
  before the copy is complete, `save` starts over, up to five times. A very busy app may need a quieter moment.
- Cloudflare's history of a new database starts a few minutes after its first use. Rewinding further back fails with "Requested
  time is before this database existed" and changes nothing.
- During `load` the app answers 503. If it is interrupted, it goes on doing so: run `load` again, or `undo`.
- A number beyond 2^53 cannot pass through JavaScript unchanged. `save` stops if it finds one.
- **Loading a large database can stop every app in the account for the rest of the day.** The Free plan allows 100,000
  written rows a day, and rows that `load` deletes, rows it writes and their index entries all count.

`tools/backup/check.sh <app>` checks saving and loading in a local Worker, `tools/backup/copycheck.mjs` the copying alone.
Rewinding has no local equivalent.
