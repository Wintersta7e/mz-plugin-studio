# MZ Plugin Studio User Guide

A comprehensive guide to creating RPG Maker MZ plugins with MZ Plugin Studio.

## Getting Started

### Launching the Application

**Development Mode:**

```bash
cd mz-plugin-studio
npm run dev
```

**Built Application:**
Run the executable from the `dist/` folder after building with `npm run build:win`.

### First Launch

When you first open MZ Plugin Studio, you'll see:

- An empty sidebar on the left (your plugin list)
- The main editing area (currently empty)
- Project and plugin controls in the sidebar

---

## Interface Overview

### Menus (Title Bar)

The menus **File**, **Edit**, **View**, **Navigation** and **Help** hold every command that has a key, with the key beside it. An item does the same as its key. It is greyed out when it needs an open plugin or project and there is none.

Press **F10** to reach the menus from the keyboard. **Left** and **Right** move between them, **Enter**, **Space** or **Down** opens one, **Up** and **Down** move through its items and **Enter** runs one. **Esc** closes the menu and **Tab** leaves the row.

To move the window, drag any part of the title bar beside the menus and the window buttons.

### Sidebar (Left Panel)

- **Plugin List** - All open plugins as tabs
- **+ Button** - Create a new plugin
- **Folder Icon** - Load an RPG Maker MZ project

### Main Editor (Center)

Tabs for different aspects of your plugin:

| Tab            | Purpose                                                                  |
| -------------- | ------------------------------------------------------------------------ |
| **Meta**       | Plugin name, version, author, description, dependencies, note parameters |
| **Parameters** | Configuration options users can set                                      |
| **Commands**   | Plugin commands callable from events                                     |
| **Structs**    | Complex nested data structures                                           |
| **Code**       | The plugin's own code (read-only in raw mode)                            |

### Code Editor (Left Panel - Code Tab)

- **Monaco Editor** - Same editor used in VS Code
- **MZ Autocomplete** - RPG Maker MZ classes and global objects with IntelliSense, sorted by real-world popularity
- **Code Snippets** - Type a snippet prefix such as `alias` or `plugincmd` for quick scaffolding
- **Template Insertion** - Click **Insert Template** (the wand icon) to browse and insert code templates

### Generated Code Preview (Right Panel)

- Real-time JavaScript preview (read-only)
- Syntax highlighting
- Validation errors and warnings
- **Raw** button - Toggle raw mode for imported plugins (keeps the file's text and rewrites only the annotation blocks you changed)
- **Diff** button - Compare generated output against saved file
- **Copy** and **Export** buttons
- **Export dropdown** (chevron) - Export as README.md, .d.ts, or plugins.json entry
- **Hide code preview** (the last button of its header) - Gives the editor the whole width. The button that then stands at the right edge, **Show code preview**, brings the preview back at the width it had. **Ctrl+B** and **Toggle code preview** in the **View** menu do the same
- **Divider** - Drag the bar between the editor and the preview to resize it, or double-click it to go back to the default width. From the keyboard, press **Tab** until the bar is highlighted: **Left** and **Right** move it in small steps, **Home** makes the preview as wide as it can be and **End** as narrow
- **Narrow window** - The editor keeps at least 320 pixels. The preview gets narrower first, down to 300 pixels, and is hidden when even that does not fit, for example in a small window with both the Plugin Browser and Project Data open. Close a side panel, make the window wider or zoom out, and it comes back at the width you chose. While there is no room, no button offers it, and **Ctrl+B** says so and leaves your choice to show or hide it as it was. Where the editor is narrower than its row of tabs, scroll the row to reach the others. In the smallest window with both side panels open, zooming in leaves the editor less than 320 pixels, and at 150% almost nothing: close a panel or zoom out

---

## Creating Your First Plugin

### Step 1: Create a New Plugin

Click the **+** button in the sidebar or use **Ctrl+N**.

To start from a ready-made feature instead, choose **New from template** on the welcome screen or in the **File** menu, pick a template and click **Insert Code**. The new plugin already holds the code, and its name is ready to type.

### Step 2: Set Metadata

In the **Meta** tab, fill in:

| Field        | Example                  | Required      |
| ------------ | ------------------------ | ------------- |
| Plugin Name  | MyFirstPlugin            | Yes           |
| Version      | 1.0.0                    | Yes           |
| Author       | YourName                 | Yes           |
| Description  | Adds cool features       | Yes           |
| URL          | https://...              | No            |
| Target       | MZ                       | Yes (default) |
| Help         | Detailed instructions... | No            |
| Dependencies | PluginBase               | No            |
| Order After  | AnotherPlugin            | No            |
| Order Before | LoadMeLater              | No            |

### Step 3: Add Parameters (Optional)

Click **Add Parameter** in the Parameters tab to add configuration options.

### Step 4: Add Commands (Optional)

Click **Add Command** in the Commands tab to add plugin commands. A code skeleton is automatically inserted into the Code tab so you can immediately write the implementation logic.

### Step 5: Write Custom Code

Switch to the **Code** tab to write your plugin's implementation logic. Code skeletons for commands and parameter usage comments are auto-generated when you add them. The Monaco editor provides MZ-specific autocomplete — type a class name like `Game_Actor` to see available methods.

### Step 6: Insert Code Templates (Optional)

In the Code tab, click the template icon to add boilerplate code for common patterns.

### Step 7: Export

Press **Ctrl+S** to save into the loaded project's `js/plugins/` folder, or click **Export** to choose where to save. The app asks before replacing a file this plugin did not come from.

---

## Working with Parameters

Parameters are configuration options that users can set in the Plugin Manager.

### Adding a Parameter

1. Go to the **Parameters** tab
2. Click **Add Parameter**
3. Fill in the parameter details

### Parameter Properties

| Property        | Description                     |
| --------------- | ------------------------------- |
| **Name**        | Internal identifier (no spaces) |
| **Text**        | Display label in Plugin Manager |
| **Description** | Help text shown to users        |
| **Type**        | Data type (see below)           |
| **Default**     | Default value                   |

### Parameter Types

The examples below cover common types; the type dropdown in the **Parameters** tab lists them all.

#### Basic Types

**String**

```
Name: playerName
Text: Player Name
Type: string
Default: Hero
```

**Number**

```
Name: maxHealth
Text: Maximum Health
Type: number
Default: 100
Min: 1
Max: 9999
Decimals: 0
```

**Boolean**

```
Name: enableFeature
Text: Enable Feature
Type: boolean
Default: true
On Label: Enabled
Off Label: Disabled
```

**Select (Dropdown)**

```
Name: difficulty
Text: Difficulty
Type: select
Options:
  - Easy (value: easy)
  - Normal (value: normal)
  - Hard (value: hard)
Default: normal
```

**Combo (Editable Dropdown)**

A dropdown with predefined options that also allows free-text input. Useful for providing suggestions while still allowing custom values.

```
Name: fontFamily
Text: Font Family
Type: combo
Options:
  - GameFont
  - Arial
  - Times New Roman
Default: GameFont
```

Options are entered one per line. Use `value|Display Text` format for separate internal values and display labels.

**Note (Multiline Text)**

```
Name: customScript
Text: Custom Script
Type: note
Default: // Your code here
```

#### Game Data Types

These types create dropdowns populated with your game's data:

| Type         | Shows                                    |
| ------------ | ---------------------------------------- |
| variable     | Game variables                           |
| switch       | Game switches                            |
| actor        | Actors                                   |
| class        | Classes                                  |
| skill        | Skills                                   |
| item         | Items                                    |
| weapon       | Weapons                                  |
| armor        | Armors                                   |
| enemy        | Enemies                                  |
| troop        | Troops                                   |
| state        | States                                   |
| animation    | Animations                               |
| tileset      | Tilesets                                 |
| common_event | Common events                            |
| map          | Maps                                     |
| icon         | Icon index (MZ shows icon sheet browser) |

**Example: Variable Selection**

```
Name: targetVariable
Text: Target Variable
Type: variable
Default: 1
```

**Example: Map Selection**

```
Name: targetMap
Text: Target Map
Type: map
Default: 1
```

**Example: Location**

```
Name: startPosition
Text: Start Position
Type: location
```

MZ shows a map-and-position picker. The generated code reads the value as an object with `mapId`, `x` and `y`, each a string of digits (`"0"` when unset); convert with `Number()` before use.

#### Advanced Types

**File**

```
Name: backgroundImage
Text: Background Image
Type: file
Directory: img/pictures
```

**Struct (Complex Object)**

```
Name: characterData
Text: Character Data
Type: struct
Struct Type: CharacterInfo
```

**Array**

```
Name: itemList
Text: Item List
Type: array
Element Type: number
```

Arrays support all parameter types as their element type, including struct, combo, icon, and map.

**Hidden**

A parameter that exists in the plugin code but is invisible in the RPG Maker MZ Plugin Manager. Useful for internal version tracking or configuration that shouldn't be user-editable.

```
Name: _dataVersion
Text: Data Version
Type: hidden
Default: 1
```

### Nested Parameters

Use the **Parent** field to create collapsible parameter groups:

```
Parameter 1:
  Name: displaySettings
  Text: Display Settings
  Type: boolean

Parameter 2:
  Name: windowWidth
  Text: Window Width
  Type: number
  Parent: displaySettings

Parameter 3:
  Name: windowHeight
  Text: Window Height
  Type: number
  Parent: displaySettings
```

This creates a "Display Settings" toggle that shows/hides the width and height options.

### Reordering Parameters

Drag parameters by their handle (grip icon) to reorder them.

---

## Bulk Parameter Operations

When working with plugins that have many parameters, bulk operations save time.

### Multi-Select

Click the **checkbox** next to any parameter to select it. The toolbar above the list acts on the parameters you selected:

| Action         | Description                                    |
| -------------- | ---------------------------------------------- |
| **Select All** | Select all parameters                          |
| **Duplicate**  | Copy selected parameters (adds `_copy` suffix) |
| **Delete**     | Delete all selected parameters                 |
| **Export**     | Save selected parameters to a `.mzparams` file |

### Import Parameters

Click the **Import** dropdown, which works in a plugin with no parameters too, to import parameters from:

| Source          | Description                                                     |
| --------------- | --------------------------------------------------------------- |
| **From File**   | Load a `.mzparams` file previously exported                     |
| **From Plugin** | Browse project plugins and pick individual parameters to import |

The Import from Plugin option opens a picker dialog showing all plugins in your loaded MZ project. Select a plugin, check the parameters you want, and click Import.

### Parameter Presets

Save parameter sets as reusable presets:

1. Select one or more parameters using the checkboxes
2. Click **Presets > Save Selection as Preset...**
3. Enter a name for the preset
4. To apply a preset later, click **Presets > [preset name]**

Presets are managed in **Settings > Data > Parameter Presets**.

### .mzparams File Format

Exported parameter files are JSON with a version field. Importing reads any file this app has exported. A file made by a newer version is refused with a message. Parameters of an unknown type are skipped, fields of the wrong type and unknown fields are dropped, and a report lists what was left out.

---

## Creating Plugin Commands

Plugin commands let event makers call your plugin's features.

### Adding a Command

1. Go to the **Commands** tab
2. Click **Add Command**
3. Set the command name (internal identifier)
4. Set the display text (shown in the event editor)
5. Add arguments as needed

### Command Properties

| Property        | Description                  |
| --------------- | ---------------------------- |
| **Name**        | Internal identifier          |
| **Text**        | Display name in event editor |
| **Description** | Help text                    |

### Command Arguments

Arguments are inputs to your command. They support all the same types as parameters.

**Example: Spawn Enemy Command**

```
Command Name: spawnEnemy
Display Text: Spawn Enemy
Description: Spawns an enemy on the current map

Arguments:
1. enemyId (type: enemy) - Which enemy to spawn
2. x (type: number) - X coordinate
3. y (type: number) - Y coordinate
```

### Auto-Generated Code Skeletons

When you add a command, a code skeleton is automatically inserted into the **Code** tab:

```javascript
// --- spawnEnemy ---
PluginManager.registerCommand(PLUGIN_NAME, 'spawnEnemy', function(args) {
    // TODO: Implement spawnEnemy logic
});
```

You can immediately fill in the implementation. The Generated Code preview (right panel) will **not** duplicate `registerCommand` blocks that already exist in your custom code.

When you rename a command, the skeleton in the Code tab is automatically updated to match the new name. So is the name registered by a **Plugin Commands** template you inserted there, as long as the template's **Plugin Name** is your plugin's name. Any other place your code uses the name stays as it is.

A **Plugin Commands** template you insert in the Code tab adds its command and arguments to the **Commands** tab, so the command shows up in RPG Maker MZ's event editor. If the plugin already has a command of that name, that command stays as it is.

### Generated Code

The final generated output combines your custom code with auto-generated parameter parsing:

```javascript
PluginManager.registerCommand("YourPlugin", "spawnEnemy", function(args) {
    const enemyId = Number(args.enemyId);
    const x = Number(args.x);
    const y = Number(args.y);

    // Your implementation here
});
```

---

## Custom Code vs Generated Code

Understanding the two panels is important:

**Code Tab (left panel)** — Your editable custom code. This is where you write implementation logic, and where auto-generated skeletons appear when you add commands or parameters. This code is stored in the plugin and preserved across edits.

**Generated Code Preview (right panel)** — The final plugin output (read-only). This combines the auto-generated header block (metadata, parameters, commands) with your custom code inside an IIFE wrapper. The generator automatically:

- Parses parameters into variables
- Registers commands (skipping any already in your custom code)
- Wraps everything in an IIFE with `'use strict'`

---

## Using Structs

Structs define complex, reusable data structures.

### Creating a Struct

1. Go to the **Structs** tab
2. Click **Add Struct**
3. Name your struct (e.g., "CharacterInfo")
4. Add fields to the struct

### Struct Fields

Struct fields work like parameters but define the structure of your custom data type.

**Example: CharacterInfo Struct**

```
Struct Name: CharacterInfo

Fields:
1. name (string) - Character name
2. level (number) - Starting level
3. class (class) - Character class
4. portrait (file, dir: img/faces) - Face image
```

### Using Structs in Parameters

After defining a struct, use it in parameters:

```
Name: mainCharacter
Text: Main Character
Type: struct
Struct Type: CharacterInfo
```

Or in arrays:

```
Name: partyMembers
Text: Party Members
Type: array
Element Type: struct
Struct Type: CharacterInfo
```

### Setting Struct Default Values

When a parameter uses a struct type, an inline default value editor appears below the struct type selector. This lets you set the initial values for each struct field without writing JSON by hand.

**Using the editor:**

1. Select a struct type for your parameter
2. The editor displays each struct field with a type-appropriate input (number fields, boolean toggles, select dropdowns, text inputs)
3. Fill in the values you want as defaults
4. The generated `@default` annotation is updated automatically

**Buttons:**

- **Fill from struct defaults** — populates each field with its own `@default` value from the struct definition
- **Clear** — removes the default value entirely

**Validation:**

- A green checkmark indicates valid JSON
- A yellow warning appears for unknown field names
- A red error appears for malformed JSON (rare when using the form)

**MZ format note:** All values in struct defaults are stored as strings per RPG Maker MZ convention, even numbers and booleans (e.g., `{"x":"100","visible":"true"}`).

---

## Code Templates

Templates provide ready-to-use code patterns for common plugin tasks.

### Accessing Templates

1. Go to the **Code** tab
2. Click **Insert Template** (the wand icon) in the code editor
3. Browse categories, search by name, or check your **Favorites** and **Recently Used**
4. Select a template
5. Configure the template options. A **Plugin Name** option already holds the name of your plugin
6. Preview the generated code
7. Click **Insert Code** (or press **Ctrl+Enter**)

### Favorites and Recently Used

- Click the **star icon** on any template to add it to your Favorites
- The **Recently Used** section shows templates you've inserted recently
- Both appear at the top of the sidebar for quick access

### Template Categories

Templates are grouped into categories in the template dialog's sidebar. Select a category to see its templates; each one shows a description and the options it takes before you insert it.

---

## Multi-Language Support

MZ Plugin Studio supports creating localized plugins for Japanese and Chinese.

### Adding Translations

1. In the **Meta** tab, find the language tabs (EN / JA / ZH)
2. Click a language tab to edit that localization
3. Fill in the translated description and help text

### What Gets Localized

- Plugin description (`@plugindesc`)
- Help text (`@help`)

Parameter names and descriptions are typically kept in English for technical consistency.

### Generated Output

```javascript
/*:
 * @plugindesc English description
 * @help English help text
 */

/*:ja
 * @plugindesc 日本語の説明
 * @help 日本語のヘルプ
 */

/*:zh
 * @plugindesc 中文描述
 * @help 中文帮助
 */
```

---

## Plugin Dependencies

MZ Plugin Studio tracks dependencies between plugins in your project.

### Declaring Dependencies

In the **Meta** tab, you can declare:

| Field            | Annotation     | Meaning                                                                            |
| ---------------- | -------------- | ---------------------------------------------------------------------------------- |
| **Dependencies** | `@base`        | Hard dependency — plugin will not work without this. Shows as an error if missing. |
| **Order After**  | `@orderAfter`  | Soft hint — plugin should load after this. Shows as a warning if missing.          |
| **Order Before** | `@orderBefore` | Soft hint — plugin should load before this. Shows as a warning if missing.         |

### Dependency Analysis

When you load an MZ project, the studio scans all plugin files in `js/plugins/` and validates:

- **Missing dependencies** — A `@base` plugin not found in the project (error)
- **Missing order hints** — An `@orderAfter` or `@orderBefore` target not found (warning)
- **Plugins not read** — A plugin named by one of these tags is in the project, but its file could not be read (warning)
- **Circular dependencies** — A depends on B, B depends on A (error)
- **Load order violations** — Plugin loads before its dependency (warning)
- **Duplicate plugin names** — Same plugin name in multiple files (warning)

### Health Badge

A colored badge appears in the status bar:

| Color  | Meaning                                                                 |
| ------ | ----------------------------------------------------------------------- |
| Green  | All dependencies satisfied, correct load order                          |
| Yellow | Warnings only (missing soft hints, plugins not read, load order issues) |
| Red    | Errors (missing hard dependencies, circular deps)                       |

Click the badge to see the full issues list.

### Available Plugins Hint

Below the Dependencies and Order After fields in MetaEditor, toggle the "Available plugins" hint to see all plugin names found in your project. This helps you type the correct plugin name.

---

## Plugin Conflict Detection

The conflict detector scans all plugins in your project for **prototype method overrides** and flags when two or more plugins override the same method — a common source of hard-to-debug compatibility issues.

### Accessing the Analysis View

1. Load an RPG Maker MZ project
2. Click the **Analysis** tab at the top of the editor area (next to **Editor**)
3. The Analysis view shows three sections: Overview, Conflicts, and Dependencies

### Overview Card

Shows quick stats at a glance:

| Stat                  | Description                                         |
| --------------------- | --------------------------------------------------- |
| **Plugins**           | Total plugins scanned in the project                |
| **Overrides**         | Total prototype method overrides across all plugins |
| **Conflicts**         | Number of methods overridden by 2+ plugins          |
| **Dependency Issues** | Errors and warnings from dependency analysis        |

### Conflicts Card

Each conflict shows:

- **Method name** — e.g., `Game_Map.prototype.update`
- **Severity badge** — `warning` (popular class, popularity >= 10) or `info` (unpopular/unknown class)
- **Plugin chain** — Which plugins override this method, in load order

Conflicts are sorted with warnings first, then alphabetically within the same severity.

### What Gets Detected

The detector looks for two patterns in plugin code (ignoring comments and strings):

1. **Direct assignment:** `ClassName.prototype.method = function() { ... }`
2. **Alias capture:** `const _old = ClassName.prototype.method;`

### Severity Levels

Severity is based on the class's popularity across the MZ plugin ecosystem:

| Severity    | Meaning                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| **Warning** | A frequently-overridden class (e.g., `Game_Map`, `Scene_Battle`) — conflicts here are more likely to cause issues |
| **Info**    | A rarely-overridden or custom class — conflicts may be intentional                                                |

### Rescanning

Click the **Rescan** button to re-analyze after making changes. Scanning also runs automatically when you load or switch projects.

### Exporting the Report

Click **Export report** to save the analysis as a Markdown file, for example to send it with a bug report. It holds the conflicts and dependency issues the view shows, how many plugins were scanned, and each plugin file that could not be read, with the reason. It names the project's folder, but not where the folder is on your computer. The button is off while a scan runs and after a scan that failed.

### Limitations

- Only detects prototype assignment patterns (not `Object.defineProperty`)
- Alias pattern requires a semicolon or comma at the end of the line
- Does not analyze whether conflicting overrides are actually incompatible (some conflicts are safe if both plugins call the original method)

---

## Note Parameters (Deployment)

Note parameters (`@noteParam` groups) tell RPG Maker MZ's deployment packager which database note fields reference files that should be included in the exported game.

### Adding Note Parameters

In the **Meta** tab, scroll to the **Note Parameters** section and click **Add Note Parameter**. Each entry has:

| Field         | Annotation   | Description                                 |
| ------------- | ------------ | ------------------------------------------- |
| **Name**      | `@noteParam` | The note tag name (e.g., `Portrait`)        |
| **Type**      | `@noteType`  | Usually `file`                              |
| **Directory** | `@noteDir`   | Asset directory (e.g., `img/pictures/`)     |
| **Data**      | `@noteData`  | Database target (e.g., `actors`, `enemies`) |

### Example

If your plugin adds a `<Portrait:filename>` note tag to actors that references images in `img/pictures/`:

```
Name: Portrait
Type: file
Directory: img/pictures/
Data: actors
```

This generates:

```javascript
 * @noteParam Portrait
 * @noteType file
 * @noteDir img/pictures/
 * @noteData actors
```

### Required Assets

Files your plugin loads by name, which no database entry or event references, are excluded when a game is deployed with unused files removed. List them in **Required Assets** on the **Meta** tab, one path per line (for example `img/pictures/Logo`); each becomes a `@requiredAssets` line.

---

## Auto-Documentation

The auto-doc feature generates help text from your plugin's metadata.

### Generating Help Text

1. In the **Meta** tab, click the **sparkles button** next to the Help field
2. A complete help text is generated from your plugin's parameters, commands, and structs
3. Review and edit the generated text as needed

The generated help includes:

- Plugin description
- Parameter list with types and defaults
- Command reference with argument details
- Struct field documentation

---

## Project Integration

Loading your RPG Maker MZ project enables powerful features.

### Loading a Project

1. Click **Open Project** in the sidebar
2. Navigate to your RPG Maker MZ project folder
3. Select the project folder (the one containing `Game.rpgproject`), or a folder inside it up to two levels down, such as `js` or `js/plugins`: the app opens the project that holds it

If the folder cannot be opened as a project, a message names the folder and the reason.

A project in the recent projects list opens straight away only when the app trusts its folder: it is the RPG Maker MZ project folder that holds a folder you picked with **Open Project**, the pick itself or up to two folders above it, or you confirmed opening it, in this version or later on this computer (the app keeps the 20 folders used most recently). Otherwise the app first asks whether to open that folder, saying "The app has no record of this folder being chosen with Open Project or confirmed here.", and **Cancel** is the default; choosing **Open** trusts the folder from then on. A picked folder that is not in a project is never trusted. A project folder on a network share is never asked about: until you pick it, or a folder inside it, with **Open Project**, the app refuses to open it from the list. Saving, loading and listing plugins in a project works only on the project that is open.

### Plugin Browser

With a project loaded, press **Ctrl+Shift+E** or click **Plugin Browser** in the sidebar to list every `.js` file in the project's `js/plugins/` folder. Search by name, filter or sort the list, and click a plugin to open it.

### Benefits of Loading a Project

**Populated Dropdowns**

- Variable parameters show your game's variables with names
- Switch parameters show your game's switches with names
- Actor, item, skill, etc. parameters show actual game data

**Direct Save**

- **Ctrl+S** saves directly to your project's `js/plugins/` folder
- Plugins are immediately ready to use

### What Gets Loaded

| Data          | Source File            |
| ------------- | ---------------------- |
| Actors        | data/Actors.json       |
| Classes       | data/Classes.json      |
| Skills        | data/Skills.json       |
| Items         | data/Items.json        |
| Weapons       | data/Weapons.json      |
| Armors        | data/Armors.json       |
| Enemies       | data/Enemies.json      |
| Troops        | data/Troops.json       |
| States        | data/States.json       |
| Animations    | data/Animations.json   |
| Tilesets      | data/Tilesets.json     |
| Common Events | data/CommonEvents.json |
| Switches      | data/System.json       |
| Variables     | data/System.json       |

---

## Importing Existing Plugins

You can import existing .js plugins to edit them.

### Importing a Plugin

1. Load the project the plugin belongs to (see Project Integration)
2. Open the **Plugin Browser** (**Ctrl+Shift+E**) and click the plugin
3. The plugin metadata, parameters, and commands are parsed and loaded

### What Gets Imported

- Plugin metadata (name, version, author, description, help)
- Parameters with all attributes
- Plugin commands with arguments
- Struct definitions
- Multi-language blocks
- Custom code: all of the file's code as it is. If the app wrote the file, only your own code, as long as the lines above it are still ones the app writes. Else, such as after you added a line there, or removed or renamed a parameter in raw mode, it is all of the code
- Raw source (the complete original file, for raw mode)

### Limitations

- Heavily customized plugin formats may not parse correctly
- With raw mode off, a save puts the file's code inside a function. A name other plugins read from the top level of the file, such as `var Imported`, no longer reaches them, and code that needs non-strict JavaScript, such as a variable set without being declared or `this` in a plain function, can stop with an error
- Code that the Code tab shows in full reads its parameters itself. If you change a parameter in the app later, change it in that code too
- When the Code tab shows only your own code, a save with raw mode off writes the lines above it again from the Meta, Parameters and Commands tabs. A plugin name, a command name, a default value or a way of reading a parameter that you changed by hand in those lines is replaced
- A plugin opened in an earlier version keeps the code it was read with, which can be only a part. Close its tab and open the file again to read all of it

### Tips for Importing

- Make a backup of your original plugin
- After importing, review all parameters for accuracy
- Saving an imported plugin keeps the file's own text; see [Raw Mode](#raw-mode) for what a save changes and when it refuses

---

## Raw Mode

When you import an existing plugin, MZ Plugin Studio stores the complete original source. For a UTF-8 file, an imported plugin saved without edits is written back byte-identical, line endings and byte order mark kept; after edits only the annotation blocks whose content changed are rewritten, and code is added only for parameters and commands added since the file was loaded. The app never regenerates an imported plugin's code unless you turn raw mode off and confirm.

Plugin and `.mzparams` files are read as UTF-8 only. A file saved in another encoding (Shift_JIS, for example) is refused when you open or reload it, import parameters from it (from a plugin or a `.mzparams` file) or compare it in the diff view, with an error naming the file, because its text could not be saved back unchanged. Convert the file to UTF-8 in a text editor and try again.

### Auto-Enable

Raw mode is **automatically enabled** when you import an existing plugin. This ensures imported plugins maintain maximum fidelity by default.

In raw mode the Code tab, the template inserter and the localized description and help fields are read-only, because raw mode keeps the file's own code and language blocks. The first save of an imported plugin with raw mode off asks first, because it regenerates the whole file: its code is then what the Code tab shows. **Save All** does not ask: it lists such a plugin as not saved until you confirm a **Ctrl+S** save of it. The confirmation lasts until the app closes or raw mode is turned off again.

### When to Use Raw Mode

- Editing metadata of complex third-party plugins
- Updating parameter descriptions or defaults without touching code
- Ensuring maximum round-trip fidelity for imported plugins

### How It Works

1. Import a plugin (raw mode is auto-enabled, the **Raw** button is active)
2. Only the annotation blocks whose content changed are rewritten; language blocks (/\*:ja and others) are kept as they are, so a parameter or command you add is missing from them and RPG Maker MZ in that language does not show it
3. **New parameters** and **new commands** added since the file was loaded get parsing or registerCommand code added once; nothing is added for items the file already had. Raw mode reads the file as JavaScript to place this code
4. **New struct definitions** are added as new `/*~struct~` blocks

### When Raw Mode Refuses to Save

Raw mode does not write a file it cannot keep intact. The code preview shows why, naming the file, and **Ctrl+S** and **Save All** report it as not saved:

- **The file text is not loaded** — the tab was opened in an older version of the app, or the app's copy of the file as last read is missing. The banner offers **Reload from project** (below).
- **Header changes to a file without a main block** — the file has no `/*:` or `/*:en` annotation block to rewrite. Undo the header changes. For such a file the Meta fields outside the language tabs, the English description and help, and the Parameters, Commands and Structs tabs are read-only in raw mode, with a notice saying why, so header edits cannot be made in the first place. Parameters can still be selected, one at a time with the checkbox on each row or all together with **Select All**, and the Parameters toolbar still offers **Export** and **Save Selection as Preset**, so the selected parameters can be copied out.
- **Additions to a file that is not valid JavaScript for RPG Maker MZ** — new parameters, commands or struct blocks need the file's structure. Edits to existing annotations still save.
- **A result that would not be valid JavaScript for RPG Maker MZ** — the game could not run it, so the edit is refused. Undo the last edits.

Turning raw mode off saves regenerated code instead, after asking.

### Reload from Project

When the file text is not loaded, the banner in the code preview has a **Reload from project** button. With the plugin's project open, it reads the plugin from the project's `js/plugins/` folder again and makes it the tab's file text:

- A tab with no unsaved edits takes the file as it is now, without asking.
- A tab with unsaved edits asks first. **Cancel** (the default) changes nothing; **Replace with file** drops the edits; **Keep tab values** applies the tab's values to the reloaded file and leaves the tab marked unsaved.
- A tab last read from or saved to a file outside the open project's `js/plugins/` folder, such as the same plugin in another project, asks before reading the open project's copy; **Cancel** is the default. This needs the app to know which file the tab came from: a tab imported in 1.6.x and not saved since does not know, so it reloads from any open project that has a file of its name.

The button is disabled until a project is open. If the file cannot be read, an error names the path.

When you open a project while tabs have no file text loaded and their files are in that project's `js/plugins/` folder, a notice names up to three of those tabs and the project folder, and its **Reload** button (for example **Reload MyPlugin.js from MyGame**) reloads those tabs one after another, each as **Reload from project** does, asking about a tab only where that button would ask, and then reports how many it reloaded, naming any it did not. The notice stays until you click its button or dismiss it.

### Upgrading from 1.6.x

Version 1.6.x did not keep an imported plugin's file text, so after upgrading every imported plugin tab that was open shows the "file text is not loaded" banner, and raw mode refuses to save it. Open the plugin's project and click **Reload** in the notice that names those tabs, or **Reload from project** in each such tab.

Plugin tabs saved in 1.6.x know their file but not what it held. Until one **Ctrl+S** of such a tab, Ctrl+S asks before replacing the file and **Save All** leaves it unsaved, listed as "cannot confirm the file is unchanged". Click **Overwrite** in that Ctrl+S prompt once; after that both save it as usual.

### Header Preamble Preservation

If the original plugin has text before the `/*:` annotation block (license headers, version history, social links), raw mode preserves this preamble verbatim.

### Normal Mode vs Raw Mode

| Aspect    | Normal Mode                           | Raw Mode                                                                         |
| --------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| Headers   | Regenerated                           | Kept from the file; only blocks whose content changed are rewritten              |
| Code body | Generated from template + custom code | Kept from the file; code added only for parameters and commands added since load |
| Preamble  | Not applicable                        | Preserved verbatim                                                               |
| Best for  | New plugins, plugins you own          | Third-party plugins, metadata edits                                              |

---

## Exporting Plugins

### Export Options

**Export as .js Plugin**

1. **Ctrl+S** saves to `js/plugins/<Name>.js` in the loaded project. With no project loaded it opens a save dialog at the file the plugin was last saved to; once you choose a file, later **Ctrl+S** presses in the same session save there without the dialog.
2. **Export** always opens a save dialog. With a project loaded it writes a copy: the plugin stays marked unsaved, and **Ctrl+S** still saves it into the project.
   - Saving to a file you choose, by **Export** or by **Ctrl+S** with no project loaded, asks first when the plugin has commands and the file name is not exactly the Plugin Name, or has parameters and the file name differs from the Plugin Name in more than letter case. RPG Maker MZ finds a plugin's commands by its exact file name and its parameters by its file name in any letter case, so they would not work in a game. It asks only when the code itself names the plugin in quotes, as a command template you inserted does. The code the app generates reads the plugin's name from its file, so it needs no question.
   - The question offers **Cancel** (the default), **Choose another file**, which opens the save dialog at a file named after the plugin, and **Save anyway**. After **Save anyway** it does not ask again for that file until the app restarts.
3. Before replacing a file, the app asks when the file is not the one this tab last opened or saved, when it changed on disk since this tab read or saved it, or when the new code would stop it from compiling. **Cancel** is the default and leaves the file as it was. When the file is not the one the tab knows, **Show Diff** saves nothing and shows in the code preview how the file on disk differs from the code the save would write; the next save asks again. It is not offered for a file larger than 2 MB or one that is not UTF-8. If the saved code does not compile, a warning names the line. If it compiles in the app but is not valid JavaScript for RPG Maker MZ, such as code with the `v` flag of a regular expression, a warning says what is wrong. If it is valid but uses syntax that RPG Maker MZ's engine does not know, such as a `static { }` block in a class, `#name in object` or the regular expression flag `d`, a warning names the syntax: the file is saved, but the game cannot run it.

**Save All** — with a project loaded, **Ctrl+Shift+S** saves every open plugin that has unsaved changes to `js/plugins/`, one at a time. It never asks: a plugin whose save would need one of the questions above is not saved. One report gives the number saved and names the plugins not saved, grouped by reason, and each save that failed with its error. It also names each saved plugin whose code the game cannot run, with what is wrong. Tabs with unsaved changes and no Plugin Name are not saved; the report counts them. With no project loaded, Save All saves each plugin as **Ctrl+S** does, with every question: **Cancel** skips that plugin, and **Show Diff** ends Save All and shows the diff. The report then names the plugins it did not try.

Closing a tab with unsaved changes, with its Close button or with **Ctrl+W** for the plugin on screen, asks first and names the plugin: **Cancel**, the default, keeps the tab, and **Close Without Saving** drops its changes. **Ctrl+W** never closes the window. While a dialog of the app is open, such as Settings, it closes nothing.

### Closing the Window

Closing the window — the title-bar close button, Alt+F4 or the taskbar — asks first when any open plugin has unsaved changes, not only the one on screen. It also asks, once, when the app could not save its open tabs and settings, for example because its storage is full. The question has three answers:

- **Cancel** keeps the window open and saves nothing. Enter and Esc choose it.
- **Save all and close** saves every plugin with unsaved changes as **Save All** does, then closes the window. If a plugin is still unsaved afterwards, for example because its file changed on disk, the window stays open and the report names the plugin. If every plugin was saved but the app still cannot save its open tabs and settings, the window stays open and says so; close it again to close it anyway. While another save is still running, nothing new is saved: close the window again when that save has finished.
- **Close without saving** closes the window at once. Changes not saved to a plugin's file stay in the app's own saved tabs, as after any close, unless the app could not save those.

**Export in Other Formats**
Click the **chevron dropdown** next to the Export button:

| Format                 | Description                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| **README.md**          | Markdown documentation with installation instructions, parameter table, and command reference |
| **.d.ts**              | TypeScript declaration file with parameter and command argument interfaces                    |
| **plugins.json entry** | JSON entry for RPG Maker's plugins.js configuration file                                      |

### Validation

Before exporting, the studio validates your plugin:

**Errors** (must fix)

- A plugin name that is not a valid identifier (letters, numbers and underscores, not starting with a number)
- Translations whose language code has characters other than letters and underscores (the translation is left out)
- An empty parameter name
- Duplicate parameter names
- Two parameters whose names make the same variable name in the code (`foo-bar` and `foo_bar` both make `fooBar`)
- Duplicate command names
- Command names that are not valid identifiers
- Duplicate argument names within one command
- Two arguments of one command whose names make the same variable name in the code
- Two structs with the same name (in raw mode, such a save is refused)
- Parameters referencing a nonexistent parent
- Generated code that is not valid JavaScript for RPG Maker MZ, for example because of an unfinished line in the **Code** tab, or syntax newer than the game's engine: the game cannot run it. The message says what is wrong and gives the line and column in the preview. You can still save such a plugin, and the app warns you. This error makes the save ask first only when the code does not compile at all and would replace a file that does, not when the code is only newer than the game's engine

**Warnings** (review recommended)

- Parameter names that aren't valid JS identifiers (section dividers holding `---` or `===` excepted)
- Parameter names that are reserved words or start with a digit, so their variable in the code is renamed
- Commands that share a name with a built-in RPG Maker MZ command
- Struct parameters referencing a struct this plugin does not define
- Struct parameter defaults that are not valid JSON, or not a JSON object
- Unused struct definitions (defined but not referenced)
- Commands with no implementation in custom code
- Field text containing `*/`, which is written as `*\/` so it cannot end the comment
- Field text containing a line break, which is written as a space because each annotation is one line
- A help line starting with `@`, which is written with an invisible zero-width space before the `@` so MZ shows it as help text
- A parameter name holding a setting tag such as `@type`, which reads back as the parameter's settings when the plugin is opened again

---

## Diff View

The diff view shows a side-by-side comparison of the on-disk file vs your current generated output.

### Using Diff View

1. Click the **Diff** button in the Generated Code preview toolbar
2. Left panel shows the saved file. If the app can't open it automatically (for example, a file saved outside the open project in an earlier session), it shows the copy the app last read or wrote, or asks you to choose the file. With the copy, a line above the panels says why it is shown, and **Choose file** compares with a file you pick instead; the line then names that file
3. Right panel shows the current generated output
4. Click **Diff** again to return to normal view

The Diff button is disabled for new plugins that haven't been saved or imported yet. If the saved file cannot be read, for example because it is no longer UTF-8, an error says why and the diff does not open.

---

## Settings

Click the **gear icon** in the bottom of the sidebar to open the Settings dialog.

### Editor Tab

Configure the code editor and preview:

| Setting       | Description                                                   |
| ------------- | ------------------------------------------------------------- |
| Theme         | Dark or Light mode (applies to entire app and Monaco editors) |
| Font Size     | Code font size (10-24)                                        |
| Word Wrap     | Wrap long lines in the code preview                           |
| Minimap       | Show the minimap scroll overview                              |
| Line Numbers  | Show line numbers                                             |
| Debug Logging | Enable verbose logging for troubleshooting                    |

Changes apply immediately to the Code tab editor, Generated Code preview, and Diff View.

The **Diagnostics** section at the bottom of the Editor tab provides:

- **Debug Logging** toggle — enables verbose debug-level logging (default: info level in production, debug in dev mode)
- **Open Log Folder** button — opens the folder containing `main.log` for easy access when reporting bugs. The log contains folder names, so check it before you share it

**Log file locations:**

- Windows: `%APPDATA%\mz-plugin-studio\logs\main.log`
- Linux: `~/.config/mz-plugin-studio/logs/main.log`
- macOS: `~/Library/Logs/mz-plugin-studio/main.log`

### Defaults Tab

| Setting        | Description                                          |
| -------------- | ---------------------------------------------------- |
| Default Author | Pre-fills the author field when creating new plugins |

### Data Tab

Manage persisted data stored in your browser:

| Action                        | Description                                                           |
| ----------------------------- | --------------------------------------------------------------------- |
| Clear Recent Projects         | Remove all entries from the recent projects list                      |
| Clear Template Favorites      | Remove all favorited templates                                        |
| Clear Recently Used Templates | Clear the recently used templates history                             |
| **Parameter Presets**         | Manage saved parameter presets (delete individual or clear all)       |
| **Saved-state backups**       | Export or delete the copies kept of saved data the app could not load |

Each button shows the current count and confirms when cleared.

**Clear Recent Projects** empties the list only. The project folders the app trusts to open without asking (see [Loading a Project](#loading-a-project)) are kept in `project-roots.json` in the app's data folder, and they stay trusted after you clear the list:

- Windows: `%APPDATA%\mz-plugin-studio\project-roots.json`
- Linux: `~/.config/mz-plugin-studio/project-roots.json`
- macOS: `~/Library/Application Support/mz-plugin-studio/project-roots.json`

To make the app forget them, close it and delete that file; each folder then has to be chosen with **Open Project** or confirmed again.

When saved settings, layout, recent projects, template favorites or open plugins cannot be read at startup, the app loads what it can, keeps a copy of the saved data as a backup and says so in a startup message. **Saved-state backups** lists each copy with the kind of data it holds and its size. **Export** saves a copy to a file you choose; **Delete** removes it after asking (Cancel is the default). Only one copy of each kind is kept, so a later problem with the same kind of data is not backed up until you delete the earlier copy; export it first if you want to keep it. **Open backups** in the startup message opens this list. When some of the data was not copied, because an earlier copy is there or storage is full, the message has **Export original data** instead: it saves that data, as it was, to a file you choose, one file after another when there are several. The app keeps such data only until you close the message or the app; a file you did not save is offered again. Backups count against the same storage as everything else the app saves, so deleting them also frees space when storage is full.

The app saves open plugins, settings and layout for the next start shortly after you stop editing, not on every change, so a crash of the app can lose up to the last 2 seconds of edits to open plugins. Files on disk are never affected. A normal close, quit or reload keeps everything once saving the app's state succeeds; when it fails, the app says so and does not close the first time.

### MCP Tab

The MCP server lets a program on this computer, such as an AI assistant, work on the plugins you have open. It is off until you turn it on. After that it runs whenever the app is open, until you turn it off here.

To connect a program:

1. Switch on **MCP server** and choose **Turn On** when the app asks. The tab then shows the server's address, and the status bar shows **MCP server on**, which opens this tab when you click it.
2. Click **Copy Connection**. The copied text has the address, a line that starts with `Authorization:` and holds the access key, and on Windows also a command. It has the same as JSON.
3. In the other program's MCP settings, enter the address, and the `Authorization:` line as a header. If the program can only start another program, enter the command instead.

If the other program reads its MCP servers from a JSON file, paste the JSON into that file instead of typing anything. If the file already has `mcpServers`, add only the `mz-plugin-studio` part to it. For a program that connects to an address, the JSON looks like this, with your key in it:

```json
{
  "mcpServers": {
    "mz-plugin-studio": {
      "type": "http",
      "url": "http://127.0.0.1:50000/mcp",
      "headers": {
        "Authorization": "Bearer <access key>"
      }
    }
  }
}
```

For a program that can only start another program, here with the relay in `C:\Tools`:

```json
{
  "mcpServers": {
    "mz-plugin-studio": {
      "command": "C:\\Tools\\mz-plugin-studio-mcp-relay.exe",
      "args": []
    }
  }
}
```

The command starts the relay, `mz-plugin-studio-mcp-relay.exe`, a small helper you download from the [latest release](https://github.com/Wintersta7e/mz-plugin-studio/releases/latest). If it is in the same folder as the app when you click **Copy Connection**, the command is complete. If not, replace `<folder>` in it with the folder the relay is in. In the JSON, write each backslash of that folder twice.

| Button              | Description                                                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Copy Connection** | Copies the address and the access key, also as JSON. Treat the key like a password                                                                               |
| **New Key**         | Asks first, then makes a new access key. The old one stops working, so every program that connects to the address needs the new connection                       |
| **New Port**        | Shown when the server's port is not available. Gives the server a new port and a new key, so every program that connects to the address needs the new connection |

If a program does not connect:

- Start the app before the other program, and check that the status bar shows **MCP server on**. A program that was started first often does not try again by itself: reconnect the server in that program, or start the program again.
- If the status bar shows **MCP server not running**, the server is turned on but could not start. Click it to see why in this tab. If the server is off although you turned it on, this tab says why too.
- After **New Key** or **New Port**, click **Copy Connection** again and enter the new connection in each program that connects to the address. A program that starts the relay goes on as it is.
- If the program starts the relay, check that the path in the command leads to `mz-plugin-studio-mcp-relay.exe`. The relay's answer to the program says what is wrong and what to do. You never start the relay yourself: if you double-click it, it only says so.

What to expect from a connected program:

- It can read your open plugins, the plugins of the open project and the names in its game data, such as switches and actors.
- It can change open plugins, their custom code as a whole or piece by piece. An imported plugin's code can only be changed after you turn raw mode off. Each set of changes is one step in that plugin's undo history. Plugins it creates or opens appear in tabs in the background.
- It can save a plugin into the open project's `js/plugins` folder. The save includes your own unsaved changes to that plugin. A message names the saved file, warns you if the game cannot run its code, and stays at least until you are back in the app's window. The app keeps at most five of these messages: the oldest goes first, a warning last.
- A save you would have to decide about does not happen, for example when the file changed on disk. The program is told to ask you: press **Ctrl+S** on that plugin and answer the app's question.
- It cannot read a line longer than about 45,000 characters, or 15,000 of Japanese text, as in a minified file.

An AI assistant may send what it reads from your plugins to the company that runs it.

Give the key only to a program you trust: a saved plugin is code that your game runs. [SECURITY.md](../SECURITY.md) lists the known limits.

### About Tab

Shows the version of the app, its license and the RPG Maker trademark note. The app collects no data and sends nothing on its own.

**Read Licenses** opens the license of the app and those of the other software in it. For Electron, Chromium and Node.js it says where their notices are. Type in the search box to see only the entries that have your words in them. It works without the internet.

---

## Who Owns Your Plugins

Plugins you make with the app are yours. You may use, change, sell and license the code the app writes into them, template text included, as you like. No notice or credit is needed. This does not cover code from other plugins that you open in the app.

---

## Best Practices

### Naming Conventions

| Item        | Convention | Example         |
| ----------- | ---------- | --------------- |
| Plugin Name | PascalCase | MyAwesomePlugin |
| Parameters  | camelCase  | maxHealth       |
| Commands    | camelCase  | spawnEnemy      |
| Structs     | PascalCase | CharacterInfo   |

### Parameter Organization

1. Group related parameters using Parent
2. Put most important parameters first
3. Provide clear descriptions
4. Set sensible defaults

### Help Text

Write clear help text that includes:

- What the plugin does
- How to use each parameter
- Example use cases
- Known limitations
- Contact/support information

### Version Numbering

Use semantic versioning: `MAJOR.MINOR.PATCH`

- MAJOR: Breaking changes
- MINOR: New features
- PATCH: Bug fixes

Example: `1.2.3`

### Testing

1. Export your plugin
2. Enable it in RPG Maker MZ Plugin Manager
3. Test all parameters in different configurations
4. Test all commands in events
5. Test save/load if you store custom data

---

## Troubleshooting

### Plugin Not Appearing in RPG Maker MZ

**Causes:**

- File not in `js/plugins/` folder
- Syntax error in generated code
- Missing target declaration

**Solutions:**

1. Verify the file is in the correct location
2. Check for errors in the Code tab
3. Ensure `@target MZ` is present

### Parameters Not Showing Up

**Causes:**

- Parameter name conflicts
- Invalid type specification
- Parent parameter doesn't exist

**Solutions:**

1. Ensure unique parameter names
2. Verify type is spelled correctly
3. Check parent references exist

### Commands Not Working

**Causes:**

- Command not registered
- Argument types mismatch
- Missing implementation code

**Solutions:**

1. Check command appears in generated header
2. Verify argument types match expectations
3. Add implementation code in the body

### Import Fails

**Causes:**

- Non-standard plugin format
- Corrupted file
- Unsupported features

**Solutions:**

1. Try importing a simpler plugin first
2. Check the plugin opens in a text editor
3. Create new plugin and manually copy settings

### "Something went wrong" Error Screen

If the app shows a red error screen with a stack trace, this is the built-in error recovery:

**Solutions:**

1. Click **Try Again** to reset and continue
2. If the error persists, note the error message and file a GitHub issue

### Build Errors

**Causes:**

- Missing dependencies
- Node version mismatch
- Corrupted node_modules

**Solutions:**

1. Run `npm install` again
2. Ensure your Node.js version is the one in `package.json` `engines`
3. Delete `node_modules` and reinstall

---

## Keyboard Shortcuts

Press **F1** at any time to see this list in the app. The menus in the title bar show the same keys beside their commands.

| Key              | Does                     |
| ---------------- | ------------------------ |
| **Ctrl+S**       | Save / Export plugin     |
| **Ctrl+N**       | New plugin               |
| **Ctrl+O**       | Open project             |
| **Ctrl+Shift+S** | Save all open plugins    |
| **Ctrl+W**       | Close plugin             |
| **Ctrl+Z**       | Undo                     |
| **Ctrl+Shift+Z** | Redo                     |
| **F5**           | Regenerate preview       |
| **Ctrl+,**       | Open settings            |
| **Ctrl+B**       | Toggle code preview      |
| **Ctrl+Shift+E** | Toggle plugin browser    |
| **Ctrl+=**       | Zoom in                  |
| **Ctrl+-**       | Zoom out                 |
| **Ctrl+0**       | Reset zoom               |
| **Ctrl+1**       | Switch to Meta tab       |
| **Ctrl+2**       | Switch to Parameters tab |
| **Ctrl+3**       | Switch to Commands tab   |
| **Ctrl+4**       | Switch to Structs tab    |
| **Ctrl+5**       | Switch to Code tab       |
| **F1**           | Show keyboard shortcuts  |
| **F10**          | Open the menu            |

The zoom keys resize the whole window, from 67% to 150%, and the app keeps the size when you start it again. **Ctrl** with plus or minus works wherever your keyboard has those characters, also on the number pad.

---

## Getting Help

- **GitHub Issues** - Report bugs and request features
- **Documentation** - README.md
