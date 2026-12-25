# MZ Plugin Studio

A Windows desktop app for making and editing RPG Maker MZ plugins. You fill in forms for the plugin's
settings and commands, and the app writes the plugin file. What the plugin does in the game, you still
write yourself in JavaScript, with ready-made code templates to start from.

[![CI](https://github.com/Wintersta7e/mz-plugin-studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Wintersta7e/mz-plugin-studio/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/Wintersta7e/mz-plugin-studio?sort=semver&label=release)](https://github.com/Wintersta7e/mz-plugin-studio/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Wintersta7e/mz-plugin-studio/total?label=downloads)](https://github.com/Wintersta7e/mz-plugin-studio/releases)
[![Last commit](https://img.shields.io/github/last-commit/Wintersta7e/mz-plugin-studio/main?label=last%20commit)](https://github.com/Wintersta7e/mz-plugin-studio/commits/main)
[![License](https://img.shields.io/github/license/Wintersta7e/mz-plugin-studio?label=license)](./LICENSE)

<img src="screenshots/overview.png" alt="The app with a sample project open: the project's plugins on the left, the parameters of one plugin in the middle, its generated code on the right" width="900">

## What it is for

An MZ plugin starts with a comment block that lists its settings. RPG Maker's Plugin Manager reads that
block to build the settings window. In the game, the plugin gets every setting back as text, so it also
needs code that turns the text into numbers, lists and so on.

Both parts are repetitive, and they have to match. The app writes them together from one form. For
example, this is what it generates for a plugin with a single number parameter:

<!-- prettier-ignore -->
```js
/*:
 * @target MZ
 * @plugindesc Keeps a journal of quests.
 * @author You
 * @version 1.0.0
 *
 * @param MaxActive
 * @text Max Active Quests
 * @desc How many quests can be in progress at the same time.
 * @type number
 * @min 1
 * @max 20
 * @default 5
 *
 */

(() => {
    'use strict';

    const PLUGIN_NAME = ((fallback) => {
        // The name of this file, so that renaming the file breaks nothing
        try {
            const [url] = document.currentScript.src.split('#')[0].split('?');
            const file = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
            return file.length > 3 && file.endsWith('.js') ? file.slice(0, -3) : fallback;
        } catch (e) {
            return fallback;
        }
    })('QuestJournal');

    // Parse plugin parameters
    const params = PluginManager.parameters(PLUGIN_NAME);

    const maxActive = Number(params['MaxActive'] || 5);

    // Custom plugin code goes here

})();
```

The `PLUGIN_NAME` lines read the name of the plugin's file, because RPG Maker MZ stores the settings under that
name.

## How it works

```mermaid
flowchart LR
  new["New plugin"] --> forms
  existing["Plugin from<br/>your project"] --> forms
  project[("Your MZ project<br/>actors, items, switches")] -. names to pick from .-> forms
  forms["Forms<br/>info, parameters,<br/>commands, structs"] --> file
  code["Your code<br/>and templates"] --> file
  file["Plugin file (.js)"] --> folder["js/plugins folder<br/>of your project"]
```

## Quick start

1. Download `mz-plugin-studio-<version>-portable.exe` from the
   [latest release](https://github.com/Wintersta7e/mz-plugin-studio/releases/latest) and run it. There is
   nothing to install.
2. Click **Open Project** in the sidebar and choose the folder of your RPG Maker MZ project. This step is
   optional, but it lets you save straight into the project.
3. Press **Ctrl+N** to create a plugin, and give it a name in the **Metadata** tab.
4. Add the settings users can change in the **Parameters** tab, and the commands events can call in the
   **Commands** tab.
5. Write the plugin's code in the **Code** tab. **Insert Template** gives you a starting point.
6. Press **Ctrl+S**. The plugin is saved in the project's `js/plugins` folder. Without an open project, the
   app asks where to save it.
7. Turn the plugin on in RPG Maker's Plugin Manager, as you would with any other plugin.

The [User Guide](./docs/USER_GUIDE.md) explains every screen. If you used an older version before, read
the [upgrade notes](./docs/UPGRADING.md) first.

<details>
<summary>Check your download (optional)</summary>

Beside the app, a release has these files:

- `SHA256SUMS`, the checksums of the other files
- `sbom.cdx.json`, the list of npm packages in the app
- `LICENSE` and `THIRD_PARTY_LICENSES.md`, the licenses of the app and of the other software in it
- `mz-plugin-studio-mcp-relay.exe`, which you need only for some programs that use the
  [MCP server](#mcp-server)

Put `SHA256SUMS` in one folder with the files you downloaded, then:

```bash
sha256sum -c --ignore-missing SHA256SUMS    # the files you have arrived unchanged
gh attestation verify mz-plugin-studio-<version>-portable.exe --repo Wintersta7e/mz-plugin-studio    # this repository built the exe
```

If you downloaded the relay, run the second command with its file name too.

</details>

## What you can do with it

### Pick game data by name

With a project open, parameters for switches, variables, actors, items and other game data show the names
from your project, so you don't have to look up IDs.

<img src="screenshots/project-data.png" alt="A switch parameter whose default value is picked from the switches of the sample project" width="800">

### Add plugin commands

Describe a command and its arguments in a form. The app adds the comment block and a code skeleton for you
to fill in.

<img src="screenshots/command-builder.png" alt="The Commands tab with the arguments of one command open" width="800">

### Start from a code template

Choose a template, fill in a few fields, check the preview and insert the code.

<img src="screenshots/template-inserter.png" alt="The template window with a plugin command template filled in and its code shown below" width="800">

### Edit plugins you already have

Open any plugin from your project's `js/plugins` folder. The app keeps the original code. It
rewrites only the parts of the comment block you changed, and adds code only for parameters and commands
you add. This is called [raw mode](./docs/USER_GUIDE.md#raw-mode) and is on by default for opened plugins.

### Find conflicts between plugins

The **Analysis** view lists methods that more than one plugin replaces, plugins that depend on a missing
plugin, and plugins that load in the wrong order.

<img src="screenshots/analysis.png" alt="The Analysis view of the sample project, showing a method that several plugins replace and a plugin in the wrong order" width="800">

### And also

- Compare your changes with the saved file before you save.
- See errors and warnings while you edit, such as two parameters with the same name.
- Add Japanese and Chinese translations of the plugin's texts.
- Save sets of parameters as presets and reuse them in other plugins.
- Export a README, TypeScript types (`.d.ts`) or a `plugins.json` entry.
- Work offline: the code editor is part of the app.

## Supported parameters and templates

### Parameter Types

| Group     | Types                                                                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Basic     | string, number, boolean, select, combo, note, text, hidden                                                                             |
| Game data | variable, switch, actor, class, skill, item, weapon, armor, enemy, troop, state, animation, tileset, common_event, map, location, icon |
| Advanced  | file, struct, array, color                                                                                                             |

### Code Template Library

| Category        | What the templates do                                    |
| --------------- | -------------------------------------------------------- |
| Method Aliasing | Extend a built-in MZ method without replacing it         |
| Custom Windows  | Windows, HUDs, popups and gauges                         |
| Scene Hooks     | Run code when a scene starts, updates or ends            |
| Notetags        | Read tags from note fields in the database               |
| Plugin Commands | Simple commands, commands that wait, checked input       |
| Save/Load       | Keep your plugin's data in save files                    |
| Input Handler   | React to keyboard and gamepad buttons                    |
| Battle System   | Actions, damage and turns                                |
| Sprites         | Custom sprites and animations                            |
| Map & Events    | Spawn events, movement routes, map transfers             |
| Menu System     | Custom menu scenes, title screen, menu commands, options |
| Audio           | Background music, sound effects, crossfades              |
| Messages        | Text codes, message window changes, choices              |
| Actor & Party   | Extra actor properties, party members, equipment         |

You can [add your own templates](./docs/CONTRIBUTING_TEMPLATES.md) to the source code.

## MCP server

A program on your computer, such as an AI assistant, can work on the plugins you have open in the app. It
connects through MCP, the Model Context Protocol. The server for it is off until you turn it on:

1. Open **Settings**, go to the **MCP** tab and switch on **MCP server**. The app asks first; choose
   **Turn On**.
2. Click **Copy Connection** and enter what it copied in the other program's MCP settings: the address and
   an access key, or the JSON if the program is set up with a file. Treat the key like a password.

Start the app before the other program. A program that was started first has to reconnect, or be started
again, once the app is open.

Some programs cannot connect to an address and can only start another program. For those, download
`mz-plugin-studio-mcp-relay.exe` from the
[latest release](https://github.com/Wintersta7e/mz-plugin-studio/releases/latest) and put it in the same
folder as the app before you click **Copy Connection**. The copied text then has the command to enter. The
relay is not signed, so Windows may warn you about it.

A program that has the key can read and change your open plugins and save them into the open project. A
saved plugin is code that your game runs, so give the key only to a program you trust. A save makes no known
conflicting overwrite: if the file in the project is not as the app last read or saved it, nothing is
written. An AI assistant may send what it reads from your plugins to the company that runs it.

The server speaks the MCP versions `2025-11-25` and `2025-06-18`. A program that speaks only `2026-07-28`
cannot connect.

The [User Guide](./docs/USER_GUIDE.md#mcp-tab) explains the details, and [SECURITY.md](./SECURITY.md) lists
the limits.

## Good to know

- The app runs on Windows (64-bit).
- The app collects no data and sends nothing on its own.
- It does not update itself. New versions are on the
  [Releases](https://github.com/Wintersta7e/mz-plugin-studio/releases) page.
- Plugin files must be saved as UTF-8. The app refuses to open other encodings, because it could not save
  them back unchanged.
- In raw mode the app does not change translated comment blocks (`/*:ja` and others). A parameter you add
  is missing in RPG Maker for that language until you add it to the block yourself.
- If raw mode cannot save a file safely, it refuses and tells you why. The
  [User Guide](./docs/USER_GUIDE.md#when-raw-mode-refuses-to-save) lists the cases.
- This is a personal project, maintained in spare time.

## Development

You need Git and Node.js (the version under `engines` in `package.json`).

```bash
git clone https://github.com/Wintersta7e/mz-plugin-studio.git
cd mz-plugin-studio
npm install
npm run dev
```

The commands you need most:

```bash
npm run dev                # start the app and reload it on changes
npm test                   # run the tests
npm run check              # run every check, not the e2e suite
npm run check:commits      # check the messages and golden files of your commits
npm run typecheck          # check the types of the app, tests, tools, scripts and e2e
npm run build:win          # build the Windows exe into dist/
npm run e2e:prepare        # build the app the end-to-end tests use
npm run e2e                # run the end-to-end tests
npm run e2e:visual:update  # retake the reference screenshots (needs Docker)
npm run e2e:mz             # try generated plugins in a real RPG Maker MZ project
```

`npm run check` runs `ci:runtime-deps`, `lint`, `typecheck`, `typecov`, `deps`, `knip`,
`knip:production`, `ratchets`, `format:check`, `licenses`, `test:coverage` and `test:golden:coverage`.

If you change the generated code, also compare the test setup with RPG Maker MZ's own scripts:

```bash
MZ_CORESCRIPT_DIR=<core-scripts-folder> npm run test:parity
```

[docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) explains the checks and the end-to-end tests in detail.

### How the app is built

The window you see cannot read or write files itself. It asks the main process, which checks every path
first.

```mermaid
flowchart LR
  subgraph window["App window (sandboxed)"]
    ui["Forms and editor"] --> generator["Plugin generator"]
  end
  subgraph main["Main process"]
    checks["Path checks"] --> files["Read and write files,<br/>read the MZ project"]
  end
  ui <-->|preload bridge| checks
  files <--> disk[("Your project folder")]
```

| Folder          | Contents                                                   |
| --------------- | ---------------------------------------------------------- |
| `src/main/`     | Main process: windows, files, reading MZ projects          |
| `src/preload/`  | The bridge between the window and the main process         |
| `src/renderer/` | The window: forms, editor, preview, analysis and generator |
| `src/shared/`   | Types and checks both sides use                            |
| `tests/`        | Unit, integration, interface and golden-file tests         |
| `e2e/`          | End-to-end tests of the packaged app                       |
| `relay/`        | The small program some MCP clients start to connect        |
| `scripts/`      | Checks used by CI and the npm scripts                      |
| `tools/`        | Scripts that update the MZ class list for code completion  |
| `docs/`         | Guides                                                     |

## Stack

| Part      | Built with                                                                                          |
| --------- | --------------------------------------------------------------------------------------------------- |
| App       | Electron                                                                                            |
| Interface | React, Tailwind CSS, Radix UI, Zustand                                                              |
| Editor    | Monaco                                                                                              |
| Build     | electron-vite, electron-builder                                                                     |
| Tests     | Vitest (`tests/unit/`, `tests/integration/`, `tests/dom/`, `tests/golden/`) and Playwright (`e2e/`) |

## Documentation

- [User Guide](./docs/USER_GUIDE.md)
- [Upgrade notes](./docs/UPGRADING.md)
- [Changelog](./CHANGELOG.md)
- [Development](./docs/DEVELOPMENT.md)
- [Adding code templates](./docs/CONTRIBUTING_TEMPLATES.md)

## Contributing

Bug reports and ideas are welcome as [issues](https://github.com/Wintersta7e/mz-plugin-studio/issues). For
anything bigger than a small fix, please open an issue before you start on a pull request.

Run `npm run check` and `npm run check:commits` before you submit. The rules for commit messages are in
[docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md#commit-messages).

By opening a pull request you agree that your contribution is under the MIT License, that template text may
be used in generated plugins without conditions, and that you did not copy it from RPG Maker's scripts or
another plugin.

## Security

Please report security problems privately, as described in [SECURITY.md](./SECURITY.md). Always use the
latest release: versions before 1.6.1 have a
[known security problem](https://github.com/Wintersta7e/mz-plugin-studio/security/advisories/GHSA-436j-76q4-whg2).

## License

[MIT](./LICENSE). The licenses of the packages the app uses are in
[THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md). The app shows both in **Settings**, on the **About**
tab.

Plugins you make with the app are yours. You may use, change, sell and license the code the app writes
into them, template text included, as you like. No notice or credit is needed. This does not cover code
from other plugins that you open in the app.

RPG MAKER is a registered trademark or trademark owned by Gotcha Gotcha Games Inc. MZ Plugin Studio is an
unofficial tool. It is not made, endorsed or supported by Gotcha Gotcha Games Inc.

Related projects: [mz-interaction-builder](https://github.com/Wintersta7e/mz-interaction-builder) for
dialogue and [mz-scene-builder](https://github.com/Wintersta7e/mz-scene-builder) for cutscenes.
