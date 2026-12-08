# Finding title

Copy this file to `findings/<stable-id>.md`, replace the placeholders, and add one row to [INDEX.md](INDEX.md).
The ID describes the idea, not a date, agent, implementation language or one test run. Reuse it across retries.
Use separate findings when two hypotheses can be accepted or rejected independently. Delete these instructions.

- ID: `<stable-id>`
- Tags: <subsystem, mechanism, affected platform>
- Status: **<proposed | investigating | implemented | shipped | disabled | rejected | superseded>**
- Evidence scope: <design assessment, exploratory trace, microbench, application A/B, phone observation, correctness only; include gaps>
- Last checked: <YYYY-MM-DD> at `<commit>` <dirty paths or exact snapshot if relevant; review or fresh measurement?>
- Implementation or relevant code: <relative links, symbols/flags; source commit and built artifact identity when relevant>
- Related: <other findings; successor required when superseded>

## Current conclusion

<What should the next agent believe or do? Scope the claim to the tested workload/platform.
Distinguish adoption from evidence: shipped does not mean faster on every platform.>

## Hypothesis

<What work can be eliminated or made cheaper, why, and for which user-visible metric?
Estimate calls × savings for local work, then account for critical-path overlap, startup, copying,
memory and transport. Label estimates. State the expected keep/drop criteria before measuring.>

## Evidence

<Link exact benchmark log entries. Summarize decisive numbers with units, both builds, engines/devices,
sample counts/order, cold/warm state, spread, errors and limitations. Do not duplicate full raw tables.
Separate measured observations, inferred explanations and unknown causes. Distinguish wall time,
actual CPU, blocked waits, allocations/GC, memory and idle wakeups; say when not measured.>

<For proposals without measurements, say so. For invalidated measurements, link the correction and
explain which conclusions no longer follow. Keep the original evidence visible.>

### Reproduction

<Exact command from the repository root, tracked harness and fixture/version, preparation,
baseline/change artifact hashes including loaded WASM, active flags/implementation, environment
and raw report location. Name missing/local-only artifacts; do not pretend they are reproducible.
Use a durable source/fixture or documented retrieval procedure for new experiments.>

## Decision

<What was adopted, rejected, disabled or left open, and why? Include implementation commit,
release tag and deployment separately when known. Explain compatibility and memory tradeoffs.
If superseded, link the successor. “No measurable difference” is a valid outcome.>

## Revisit when

<Specific changed assumption or new evidence that could change the decision. Avoid “try again later.”>

## Next experiment

<Smallest test capable of disproving the hypothesis; required metrics, correctness checks,
keep/drop criteria and stop condition. “None needed; monitor these conditions” is valid.
Follow AGENTS.md device/run policy; an experiment plan does not authorize a deployment or repeated phone runs.>
