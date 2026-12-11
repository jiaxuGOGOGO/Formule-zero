# Handoff Freeze Record

Source: Q18_R12_workV2 commit fb272ea (HTML-side seal)

## File byte hashes (proves these copies are unmodified)
- handoff.json sha256: d3dc2fc1e71b51cfa87e44193cc369f7e83d647638f1df6e4a1aebcc263b8dfb
- handoff.schema.json sha256: a7eb45085bd87d6a6ff89c24188bc717327b6c8dae984447f1f21d2ed35fbeaf

## Design content hash (from handoff.json field, covers canonical description)
- content_sha256: 7f3fba8407a4e6fb1f21a7c7bc2459ae1e8273b1bb7548ca36c98295133e21d3

## Rules
- These files are read-only copies. Do not edit in the Unity project.
- Deleting or modifying a field is a contract change — requires registration and contract-side sign-off.
- Unity-side code reads by field name, ignores unknown fields, never iterates all segments.
