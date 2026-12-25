# Development

Details about the checks and tests of MZ Plugin Studio. The [README](../README.md#development) shows how to
set the project up and lists the commands.

On a WSL `/mnt/` path, install with `npm install --no-bin-links`.

## The checks

`npm run check` runs every check except the end-to-end tests. CI runs the same checks.

- **Lint** allows no warning and suppresses no finding.
- **Type coverage** (`typecov`) is held at 100 % in every TypeScript program.
- **Unused code** (`knip`) must report nothing, both in the whole tree and in the shipped code alone. Tag an
  export that only tests use with `@internal`.
- **Ratchets** are limits that may only get stricter. They are stored in `ratchets.json`.
  - Duplicated code has an exact limit. The check fails when the count rises, and also when it falls: lower
    the limit in the commit that removes the duplicate. When the count rises, the check prints each
    duplicate.
  - Test coverage has minimum values, which are the measured values rounded down. The check fails when
    coverage falls below one or rises a whole point above it.
  - A change that loosens a limit fails.

[scripts/README.md](../scripts/README.md) describes each script.

A test run fails when a test is skipped, left as a todo or marked as expected to fail. The parity test below
is the one exception.

## Generated plugins

`npm run test:golden` compares the generated plugins with saved files, the golden files.

The tests load generated plugins with a small stand-in for RPG Maker MZ's plugin loader. The parity test
checks that this stand-in behaves like MZ's own core scripts. It needs a local RPG Maker MZ install, so it
is skipped unless `MZ_CORESCRIPT_DIR` names the folder that holds `rmmz_managers.js` and the other core
scripts:

```bash
MZ_CORESCRIPT_DIR=<core-scripts-folder> npm run test:parity
```

Run it after changing `tests/helpers/mz-runtime.ts`, `tests/helpers/mz-conformance.ts` or generated output.
It was last compared with core scripts v1.10.0 (the version in the first lines of `rmmz_managers.js`), and
no plugin behaved differently.

## End-to-end tests

These tests drive the packaged app, and CI requires them.

```bash
npm run e2e:prepare
npm run e2e
```

- `npm run e2e:prepare` always builds the app again. `npm run e2e:prepare -- --reuse` keeps a build that is
  already there.
- On Linux, `npm run e2e` needs a display: `xvfb-run -a -s "-screen 0 1920x1080x24" npm run e2e`.

### The MCP relay

`relay/mz-plugin-studio-mcp-relay.cs` is the small program that connects clients to the app's MCP server when
they can only start a program. Only Windows can compile it, with the C# compiler Windows already has:

```bash
node scripts/compile-relay.mjs
```

On Windows, `npm run e2e:prepare` does this too, and `npm run e2e` then runs the relay against the app.
`npm run build:win` does not build the relay. On Linux, the tests read its source but never compile or run
it, so they can pass while the file does not compile. After a change to it, run the end-to-end tests on
Windows or wait for CI.

### Reference screenshots

The visual tests compare the app with reference screenshots, pixel by pixel. That only works in one fixed
Docker image on a Linux host, so there is one command for it:

```bash
npm run e2e:visual:update             # retake the reference screenshots
npm run e2e:visual:update -- --check  # only compare, write nothing
```

Not one pixel may differ. Playwright's own comparison lets a wrong pixel on a smoothed edge pass, so a second
one follows it that does not, and names the first pixels that differ.

### Tests in RPG Maker MZ

`npm run e2e:mz` installs test plugins in a copy of a local RPG Maker MZ project, starts the game in a
browser without a window, and checks that each plugin loads and that the game reaches its map. It never
writes to your project. To be sure, it lists every file with its size and time before and after the run, and
fails if anything differs.

`MZ_PROJECT_DIR` names the project folder, the one that holds `index.html`, `js/main.js`, `data/System.json`
and `package.json`. Install the browser once, then run:

```bash
node node_modules/@playwright/test/cli.js install chromium-headless-shell
npm run e2e:prepare
MZ_PROJECT_DIR=<project-path> npm run e2e:mz
```

On Linux, put `xvfb-run -a` before `npm run e2e:mz`.

On Windows you can also run the tests in MZ's own engine. Set `MZ_NWJS_EXE` to the NW.js program that MZ uses
for playtests:

```bash
MZ_PROJECT_DIR=<project-path> MZ_NWJS_EXE=<nwjs-exe> npm run e2e:mz
```

This opens a game window for each test, so run it when you don't need the computer. It also records which
JavaScript syntax the engine accepts.

## Commit messages

- The subject has at most 72 characters.
- The message has no trailer such as `Signed-off-by:` or `Co-authored-by:`, except
  `Co-Authored-By: Rooty` or `Co-Authored-By: Leafy`.

`npm run check:commits` checks these rules, and the rules for golden files and reference screenshots, for
every commit since `origin/main`.
