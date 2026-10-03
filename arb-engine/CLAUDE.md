# Arb Engine crate instructions

## Workspace

```bash
cargo build --workspace
cargo test --workspace
```

## Conventions

- `snake_case` everywhere
- tokio + tracing for all async I/O
- no unwrap() in prod paths
