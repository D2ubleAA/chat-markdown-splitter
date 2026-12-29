# Performance and memory

Run `npm run benchmark` on an idle machine. It uses only Node.js built-ins. The timing loop warms up twice, then reports the median of seven samples. Small inputs run multiple times per sample. All timings include creation of the returned object array. No API requests are included.

## Reference run for 0.1.0

Node.js 24.24.0, Windows x64, Ryzen 9 9900X. The mixed fixture repeats a heading, a 14-row Markdown table with emphasis, a quote, a link, emoji and fenced TypeScript. Input sizes below are UTF-8 bytes. See [the benchmark](./scripts/benchmark.mjs) for the exact text. Results are illustrative and can change with hardware, runtime, warmup and background activity.

| Input | Target | Bytes | Messages | Median time | Throughput |
| --- | --- | ---: | ---: | ---: | ---: |
| Prose | Telegram | 1,048,576 | 257 | 1.17 ms | 853 MiB/s |
| Mixed | Telegram | 1,096 | 1 | 0.055 ms | 19.0 MiB/s |
| Mixed | Telegram | 109,312 | 37 | 5.68 ms | 18.4 MiB/s |
| Mixed | Telegram | 1,119,396 | 375 | 53.84 ms | 19.8 MiB/s |
| Mixed | Discord | 1,119,396 | 808 | 19.83 ms | 53.8 MiB/s |
| Mixed | Slack mrkdwn | 1,119,396 | 394 | 51.05 ms | 20.9 MiB/s |
| Mixed | Slack native stream | 1,119,396 | 136 | 24.75 ms | 43.1 MiB/s |

A second, fresh Node process runs with `--max-old-space-size=32` and `--expose-gc`. It reuses one 4,096-byte prose block for a 64 MiB input, discarding outputs after reading their offsets. This run produced 16,385 messages in 102 ms including sampling. The highest pending length measured after a push was 4,096 UTF-16 units. The highest post-GC heap sample was 111 KiB above the initial sample. Process high-water RSS was 48.7 MiB, including Node, V8, native libraries and the benchmark. The old-space setting is a V8 configuration, not a process memory cap. A sampled post-GC increase is not a measurement of peak allocations.

To repeat just the memory experiment, run `node --expose-gc --max-old-space-size=32 scripts/benchmark.mjs --memory`.

## Size and engineering choices

The first reference build contains 24,654 bytes of readable runtime JavaScript, 7,829 bytes when concatenated alphabetically by path and compressed with gzip level 9. That measurement excludes declarations and documentation. Run `npm run test:pack` for current numbers and a real installation. It fails above 8 KiB gzip for the runtime or 24 KiB for the npm tarball.

- Scan incoming lines once and use a bounded lookahead for ambiguous markup. Only the working message and structural context need to survive across pushes.
- Short native Markdown lines can bypass the inline parser. Ordinary ASCII boundaries bypass ICU. The grapheme segmenter is created on demand.
- Keep code fragments separate until the writer knows whether the complete example will fit next to its introduction. Reuse labels while processing consecutive rows.
- Prefer `streamMessages` with modest deltas for long-lived sources. `splitMessage` intentionally collects every part. The caller controls input sizes, retained output and previews. String backing stores and Unicode segmentation costs vary by runtime.

## Correctness before throughput

The deterministic test suite exercises twenty tables of 125–182 hotels for every formatted target, ten cut positions inside a family emoji, additional Unicode sequences, 2,000 seeded mixed inputs, 500 adversarial combinations of markup and combining marks, a grapheme boundary oracle and a 10 MiB stream. It checks source conservation, offsets, output budgets, table associations and equivalence between entry points. Client delivery tests use mocks. Run `node --test --experimental-test-coverage` on Node.js 24 for coverage.
