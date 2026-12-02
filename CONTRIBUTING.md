# Contributing

Open an issue for a proposed behavior change, or submit a focused pull request with the expected behavior and a way to reproduce it locally. Run `npm run verify:release -- fast` with Node 24 and Anvil. For protocol, keeper or signing changes, identify the affected factory generation and include the corresponding fork test. A protocol maintainer should review changes that alter fund movements or transaction construction.

Follow [the release verification guide](docs/release-verification.md) for packaging and browser checks.
