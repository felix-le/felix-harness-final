# Worksheet — Event-day commands (Sat 05/12, hackathon)

## Step 0 — Create v3 repo + copy seed (before 10:00, on Mac)
Run this ALONE first (press Enter), then paste the block below:
```bash
setopt interactivecomments
```
```bash
gh repo create felix-harness-final --public --clone  # Create the v3 repo on GitHub (public) and clone it locally.
cd felix-harness-final  # Enter the new repo.
echo "# felix-harness-final" > README.md  # Seed README so the first commit is not empty.
git add README.md  # Stage the README.
cat > .gitignore <<'EOF'  # Write the consolidated .gitignore (14 lines; never add run*/ or /.env.example).
.DS_Store
node_modules/
.env
/harness/
brain/**
!brain/*/
!brain/*/v4-PLAN.md
.claude/commands/brain-combat.md
debate/
run-*.tgz
dist
.claude/settings.local.json
.claude/worktrees/
*.key
EOF
```
> Clone harness

```bash
git commit -m "init"  
git push -u origin main   
```

## Step 1 — Check Docker (Docker Desktop running)
```bash
docker run --rm node:22-alpine node -e "console.log('ok')"  # Docker works and can run images (expect: ok).
docker pull postgres:16-alpine >/dev/null && echo pg-ok  # Postgres image is available (expect: pg-ok).
mkdir -p /tmp/compose-smoke && cat > /tmp/compose-smoke/compose.yml <<'EOF'  # Write a tiny compose file to smoke-test compose + the Postgres healthcheck.
services:
  db: { image: postgres:16-alpine, environment: { POSTGRES_PASSWORD: pw }, healthcheck: { test: ["CMD","pg_isready","-U","postgres"], interval: 2s, retries: 20 } }
  t:  { image: postgres:16-alpine, depends_on: { db: { condition: service_healthy } }, environment: { PGPASSWORD: pw }, command: ["psql","-h","db","-U","postgres","-c","select 1"] }
EOF
docker compose -f /tmp/compose-smoke/compose.yml up --abort-on-container-exit --exit-code-from t  # Run the smoke test: db must become healthy, test container runs select 1 (expect: "1 row", exit 0).
docker compose -f /tmp/compose-smoke/compose.yml down -v  # Tear the smoke test down and remove its volumes.
```

## Step 2 — Generate harness (from v3 root)
```bash
cd <path>/felix-harness-final  # Go to the v3 repo (replace <path> with your directory).
python3 harness-files/generate.py --out run  # Generate the harness into run/ (expect: 77 files, SHA PASS).
cat run/BUILD-REPORT.md 
```

## Step 3 — Baseline checks (inside `run/`)
```bash
cd run  # Enter the generated harness.
bash .claude/hooks/selftest.sh  # Hooks self-test (expect: 11/11 pass).
node breaker-tests/helpers.selftest.ts  # Breaker-test helpers self-test (expect: 13/13 pass).
python3 tools/check-layout.py --selftest  # Layout checker self-test.
python3 tools/make-harness-page.py --check  # Harness page generator check.
python3 tools/make-beginning.py --check  # Beginning-page generator check.
python3 tools/make-ending.py --check  # Ending-page generator check.
python3 tools/export-chat-logs.py --selftest  # Chat-log exporter self-test.
sha256sum -c MANIFEST.sha256 | grep -vc ': OK$'  # Verify every generated file against its hash (expect: 0 = no mismatches).
```

## Step 4 — Preflight (in Claude Code, cwd=`run/`)
```
/preflight  # Readiness check (repo, Docker, keys, git state). Must read READY before /start.
```

## Step 5 — Start (in Claude Code, cwd=`run/`)
```
/start  # Start the run (harness commit, then the flow). Needs /preflight READY first.
```

## Step 6 — During the day (in Claude Code)
```
/flow-status      # Show where the flow is (step, job, what runs now, what is next, anything waiting on you). Read-only.
/twist <text>     # Twist arrived: paste the twist text (or file path). Saves it, parks the running job, runs the G2 twist path.
/speedup          # Short on time: cut non-essentials (never the spec, gates, green commit or push). Asks once to confirm.
/resume-flow      # Continue in a new session: reads STATUS + git state, prints a 5-line handoff, continues without asking.
/stop-to-submit   # Stop now and submit what exists: DONE/NOT DONE summary, submit layout check, commit, push, tag submission. (Already does Step 8.)
```

## Step 7 — Verify app before submit (inside `run/`)
```bash
docker compose up -d  # Start the app (database + app) in the background.
curl -s http://localhost:8080/health  # Check the app answers on /health.
docker compose down  # Stop the app.
```

## Step 8 — Submit (19:00, inside `run/`)
```bash
# Skip this step if you already used /stop-to-submit (it already pushed and tagged).
git push  # Push the final code.
git tag submission  # Tag the submitted commit.
git push origin submission  # Push the tag so the judges see the submission.
```
