# Checks

Every row has all 7 columns **in this order** (Exit numeric, Tier ∈ {`ran`, `read`, `hypothesis`}, Time `HH:MM`); the scribe validates the order, not pipe count only. Skipped counts are copied from the real Vitest output; skipped > 0 needs a reason (= `NOT RUN`).

| Check | Command | Exit | Pass / Fail / Skipped | Who | Time ET (from `date`) | Tier |
|---|---|---|---|---|---|---|
