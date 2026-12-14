# Decision: scope graphics CI to changes that can affect WASM

Status: proposed. The homepage is usable without the retained decorative GPU experiment. Building Rust and WASM for every unrelated pull request consumes CI time and makes an optional subsystem part of the review signal for event changes.

Keep the existing `graphics` job name. On pull requests, compare the actual checked-out merge commit with its base using the complete Git history. Run the Rust tests, WASM build and checked-in artifact comparison when graphics source, WASM artifacts, toolchain settings, package build configuration, this workflow or the selector changes. Changes outside these paths skip only those graphics steps; the independent site and catalog job remains unchanged. Pushes to main and manual runs always execute graphics validation.

The selector uses NUL-delimited names and disables rename detection so both old and new paths are considered. Missing or invalid commit IDs, a non-ancestor base, unavailable Git or a failed comparison cause validation to run, not to be skipped. A failure in the selector itself fails the job. Keep the path list current if new build inputs are introduced. The selector and its workflow count as inputs so their modifications cannot bypass verification.

Trade-offs: unrelated pull requests do not detect a pre-existing graphics build failure; main and manual runs still do. This change does not establish which checks repository protection requires, change branch protection or deploy anything. CI time and cost savings require measurement on actual runs. An actual branch-protection review remains a release task.
