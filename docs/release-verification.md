# Verify a Wellspring release

From the checkout, use Node 24, npm and Git. The runner resolves the requested revision to a commit, creates a fresh detached clone and installs from its lockfile. Uncommitted changes in the calling checkout are outside that revision. Each invocation prints its own results directory. The default parent directory is the operating system's temporary directory.

```sh
npm run verify:release -- fast
npm run verify:release -- full --ref HEAD --output ../wellspring-proofs --rpc-env-file /private/path/elysium.env
```

**Fast** compiles Solidity, checks the pinned holder bytecode, runs the complete local unit suite, compares the public network manifest and browser/function bundles to fresh builds, and verifies tracked inputs. It needs registry access or a populated npm cache for the lockfile install. The two accounting suites use a local Anvil executable without any upstream RPC. When it is unavailable the remaining unit files run separately, and the full unit suite is marked incomplete.

**Full** adds package and browser checks, holder payout fork checks and archive replay. Install Chrome and Anvil. Proofs that require rebuilding the excluded implementations are outside this suite. Check the run report for failures and skipped jobs.

The historical fork default is the public Elysium RPC. To supply a private endpoint or replay credential, put `ELYSIUM_RPC_URL` and `GIFT_RECEIPTS_RPC_URL` in a private dotenv file and pass its path with `--rpc-env-file`. These two settings can also come from the process environment, which takes precedence. The second endpoint must use a different origin. Use an absolute path for `CHROME_PATH` and `PLAYWRIGHT_CHROME_CHANNEL` selects an installed channel when a path is absent.

The runner allowlists tool and runtime environment variables for child processes and scopes the two RPC settings to the jobs that use them. Tools can still read files in the user home directory. Run untrusted changes in a clean environment. For jobs given a private endpoint, logs retain the exit status and withhold raw transport diagnostics. The archive check writes only the 15 verified public fields.

Anvil receives the fork URL as a process argument. On a shared machine, use a trusted local proxy without credentials in its URL. Keep fork logs private. Use a disposable host with no private files or signing keys for untrusted changes.
