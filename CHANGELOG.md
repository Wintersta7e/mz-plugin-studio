# Changelog

## [Unreleased]

## [2.0.0] - 2026-12-25

### Highlights

- **AI assistants can work on your plugins.** The new MCP server lets a program on your computer read and change the plugins you have open. It is off until you turn it on, and it needs an access key.
- **Start from a template.** **New from template** starts a plugin from ready-made code, and a command you insert from a template now shows up in RPG Maker MZ's event editor.
- **Opened plugins keep all their code.** When you open a plugin made elsewhere, the Code tab shows its whole code, and a save with raw mode off writes all of it. Before, a part of it could be lost, so the game could not run the plugin. A tab still open from an earlier version has the old part only: close it and open the file again. If you saved such a plugin with raw mode off in an earlier version, check that it still works.
- **Renaming breaks less.** The code of a new plugin reads its name from its file, so its parameters and the commands you add in the Commands tab follow a rename. A command inserted from a template keeps the old plugin name in its code: change it in the Code tab. In events you made before the rename, choose the command again.
- **The app shows what it can do.** The title bar has menus with every shortcut, everything in the window can be made larger or smaller, and the light theme is easier to read.
- **Typing stays fast** in large plugins and long parameter lists, and each tab has its own undo history.

**Before you upgrade:** close the old version first. On its first start, the new version copies your open plugins, settings and layout to a new place, once. The [upgrade notes](https://github.com/Wintersta7e/mz-plugin-studio/blob/main/docs/UPGRADING.md) say more.

### Added

- A double-click on the divider between the editor and the code preview brings back the preview's default width. With the divider focused, Home makes the preview as wide as it can be and End as narrow.
- Ctrl+= makes everything in the window larger, Ctrl+- smaller and Ctrl+0 brings back the normal size, in steps from 67% to 150%. Plus and minus work wherever your keyboard has them, also on the number pad, and the app keeps the size when you start it again.
- The question the app asks when you close the window with unsaved plugins has a third answer, **Save all and close**: it saves them as Save All does and then closes the window. A plugin that stays unsaved, for example because its file changed on disk, keeps the window open and the report names it. The window also stays open, and says why, when another save is still running or the app cannot save its open tabs and settings. **Cancel** is still what Enter and Esc choose.
- The question before a save replaces a file that changed on disk, or that the tab did not open or save, offers **Show Diff**: it saves nothing and compares the file on disk with the code the save would write. In a Save All with no project open it also ends Save All, and the report names the plugins not tried. **Show Diff** in the question about saving with raw mode off does the same there, and shows the plugin it asked about even when another one was on screen.
- The code preview counts and lists an error when the generated code is not valid JavaScript, for example because of an unfinished line in the Code tab, and gives the line and column. Before, only a save said so. Such a plugin can still be saved as before.
- The startup message about saved data the app could not load has a button. **Open backups** opens the list of copies in Settings. When some of the data was not copied, because an earlier copy is there or storage is full, **Export original data** saves it to a file you choose. Before, the next save replaced such data and it was lost.
- The title bar has menus: **File**, **Edit**, **View**, **Navigation** and **Help** list every command that has a key, with the key beside it. F10 goes to them from the keyboard, and the arrow keys, Enter and Esc work as in other programs. The game's name in the title bar is cut off when it does not fit, and the window can be dragged by it.
- **Export report** in the Analysis view saves what the view shows as a Markdown file: the conflicts, the dependency issues, and each plugin file the scan could not read, with why. When a file could not be read, the report never says that nothing is wrong. It names the project's folder but not where that folder is, so you can pass the file on.
- **New from template**, on the welcome screen and in the **File** menu, starts a new plugin from a code template: pick one, and the plugin opens with the code in it and its name ready to type. Leaving the dialog creates nothing.
- A button in the code preview's header, **Hide code preview**, gives the editor the whole width, and **Show code preview** at the right edge brings it back. Ctrl+B still does both. Where it could change nothing you see, because the window has no room for the preview or the Analysis view is open, it now says so and keeps your choice. Before, it switched the preview unseen, and you found it hidden or shown later.
- An MCP server lets a program on your computer, such as an AI assistant, read and change the plugins you have open and save them into the open project. It is off until you turn it on in the new **MCP** tab in Settings, other computers cannot reach it, and a program needs the access key that **Copy Connection** gives you, together with JSON ready to paste into the program's settings file. It can change one line of your code without sending the rest again. Each set of changes is one undo step, the app tells you when a program saved a plugin, and a save you would have to decide about is left to you. For programs that can only start another program, a release now also has `mz-plugin-studio-mcp-relay.exe`. If you check your downloads, use the new command in the README: the old one fails when you did not download every file.
- Settings has an **About** tab. It shows the version, the app's license and the RPG Maker trademark note. **Read Licenses** opens the license of the app and those of the other software in it, with a search, and needs no internet. For Electron, Chromium and Node.js it says where their notices are.
- Each release now also has `LICENSE` and `THIRD_PARTY_LICENSES.md`, so you can read the licenses without unpacking the app. The second file now names all third-party software in the download, also what is not an npm package, such as the parts of the portable exe's launcher, and holds the license text of every package. Before, both were only inside the app.

### Changed

- Saved app state (open plugins, settings, layout) is written shortly after your edits pause instead of on every change, so typing in large plugins stays fast. A crash of the app can lose up to the last 2 seconds of edits; files on disk are never affected.
- Each open plugin tab keeps its own undo history, and switching tabs no longer clears it: undo and redo step through the edits of the tab you are working in, and edits in one tab never enter another tab's history. When the tabs together hold a long history, the oldest steps of the tab edited least recently are dropped first. Reloading a tab from its file on disk is its own undo step, so one undo brings back the tab as it was before the reload.
- Long parameter lists, more than 50 parameters, open and scroll faster: the editor builds only the parameters in view and a few around them. In such a list, dragging a parameter no longer animates the other rows into their new places.
- The code preview and the compare view no longer underline errors, fade unused names or show hovers; they still highlight the code, and the raw-mode refusal notice still shows. The Code tab checks your code as before. Until you open the Code tab, the app no longer runs the code checker in the background, so it uses less memory.
- For very large imported plugins, files of more than 200,000 characters, the code preview, its warnings and the raw-mode refusal notice update a moment after typing stops instead of on every key, so typing stays fast. Saving and copying the code still use your latest edit.
- Saved state carries over once to the app's new storage location on the first start; close any earlier version before upgrading.
- An older version opened afterwards shows the saved state from before the upgrade; later changes are not carried back.
- The keyboard shortcuts dialog (F1) lists its own key under Help instead of View, and the user guide lists the same shortcuts.
- When the compare view shows the copy the app last read or wrote because it cannot open the saved file, it says why, and a **Choose file** button lets you compare with a file you pick instead. The view then names that file. Before, the button was there only when the app had no copy.
- Saving or exporting a plugin whose code uses one of three pieces of JavaScript that RPG Maker MZ's engine does not know now warns you and names them: a `static { }` block in a class, `#name in object`, and the regular expression flag `d`. The file is still written, but the game cannot run it. Save All names each such plugin in its report, and each saved plugin whose code does not compile, with what is wrong. Before, nothing told you.
- The app has a new icon: a puzzle piece with a slider between braces. The small sizes have simpler drawings of their own, so it stays clear in the taskbar and in Explorer's lists.

### Fixed

- Settings fits the window when you make everything larger. Before, in a small window at 150%, **Reset to Defaults** and the Close button of the Editor tab lay outside it. Now a tab that does not fit scrolls.
- The validator reports a struct name with a space, any character other than a letter, digit or underscore, or no name at all as an error: the studio writes such a name but cannot read it back when the plugin is opened again, so the struct was lost. A struct name with an underscore is now a warning, because RPG Maker MZ's editor accepts only letters and digits there.
- The plugin conflict check finds every prototype override in a plugin whose code holds a regex literal with a quote in it, such as `/'/g`, or a template literal nested inside another. Before, the overrides after such a literal were missed, so a conflict with another plugin could go unreported.
- A parameter, plugin or command name written in letters other than A–Z, such as `速度`, keeps those letters in the generated code and is no longer flagged as an invalid identifier. Before, each such parameter became a constant named `unnamed`, so two of them declared the same constant twice and the plugin failed to load in RPG Maker MZ. A name that mixes them with A–Z lost only those letters: the constant of `HP倍率` was `hP` and is now `hP倍率`. If a plugin that is open from an earlier version uses such a constant in its code, change the name in the Code tab before you save it (an opened plugin: before you save it with raw mode off), or the game stops with an error such as `hP is not defined`.
- A plugin command that your own code already registers is no longer registered a second time when a string or regex before it holds `//` or `/*`, such as `'a//b'`. Before, the generator read the rest of that line, or up to the next `*/`, as a comment, missed the registration and added an empty one of its own, and the validator warned that the command had no implementation.
- Saving an opened plugin with raw mode off now names, in its confirmation, each translated block the save removes from the file, such as a `/*:ja` block holding parameters or commands, or a struct block in another language. Before, the confirmation said only that code outside the Code tab would go, and the translated parameter and command text was lost without a word. When the file text is not loaded, the confirmation says the translated blocks could not be checked.
- Closing a tab no longer wipes the undo history of the tab you are working in. Before, closing any tab, even one in the background, emptied undo and redo. Closing a tab forgets that tab's history only, so an undo in the tab shown next cannot bring back the closed tab's state.
- The plugin browser matches each project file to the tab that was read from or saved to that file. Before, it matched by plugin name: a new plugin named like a project file took that file's row, so clicking the row switched to the new plugin instead of opening the file; a renamed tab lost its file's row; and a tab opened from another project's file of the same name showed as this project's file.
- Save All (Ctrl+Shift+S) with no project open saves each unsaved tab as Ctrl+S would: to the file you picked for it earlier in the session, or through the save dialog, with every question Ctrl+S asks. Cancel skips that tab and Save All goes on, and one report names the tabs saved, the tabs skipped and why, and the tabs with no plugin name. Before, Save All did nothing and said nothing without a project.
- A folder picked with Open Project that is not an RPG Maker MZ project is no longer trusted as a project folder. Before, any picked folder, even an empty one or a project's `js/plugins` folder, was kept as trusted, so if that folder later held a project, the app opened it without asking, as it asks for a folder it has no record of.
- The dependency and conflict check of a project's plugins no longer drops every plugin when one file in `js/plugins` cannot be read, such as a file that is not UTF-8, a folder named like a plugin, or a file another program holds locked. That file is left out and the others are checked. Before, the check found no plugins at all and reported nothing.
- When a project's `js/plugins` cannot be listed, for example because it is a file or access to it is denied, the plugin browser and the reload offer record the error in the log instead of taking it as a folder with no plugins. A project with no `js/plugins` folder still shows no plugins.
- A code template given a field value of the wrong type, such as a number in a text field, or with a required field left unset, now refuses to write code and names the field. Before, it wrote the value into the generated code, which could leave a plugin that fails to load. The template dialog checks the fields first, so this reached only values set outside it, such as a hand-edited saved value.
- A code template field read as a JavaScript expression, such as the replacement expression of a Custom Text Code or the value of a Damage Modifier, is refused when its brackets do not pair up outside its strings, such as `0) || (1`. Before, such text passed the check and was written into the generated code, where it could close the surrounding call early and run code of its own.
- The code templates and the parameter editor accept a name in letters other than A–Z, such as `移動`, wherever the generated code declares or reads it by that name: a plugin command and its arguments, a menu scene, window, command or option symbol, a notetag and its property, and a function, property or save data name. Before, each was refused as not a valid identifier, though the generator writes such names. A menu scene, window or command symbol now also keeps its letters, and a `$`, in the class and method names made from it; before, they were dropped.
- A saved editor font size outside the sizes Settings offers loads as the nearest size it offers. Before, a hand-edited or damaged saved size, such as 2 or 200, was used as it was, though Settings could not set it.
- A plugin name with a space, a hyphen or a leading digit, such as `My Plugin`, `my-plugin` or `2nd`, is no longer refused as an invalid identifier. The generated code passes the name to RPG Maker MZ as a quoted string, so the validator now checks it by the rule a save checks the file name by: a name that cannot be a file name on Linux or Windows, such as one holding `/` or `:` or the device name `CON`, is refused, and the error says why.
- The generated plugin carries its version as a `@version` line after `@author`, and opening a plugin reads its `@version`. Before, the version was never written, and a plugin opened again showed `1.0.0` whatever its file said. Raw mode writes the line into the plugin block it rewrites only when the file had one or you changed the version, so an opened file without the line gains none from another edit.
- Saved app state (open plugins, settings, layout) reaches the disk as soon as the app stores it. Before, it reached the disk about 5 seconds later, so killing the app, or a crash of the whole app, in that time lost edits the app had already saved.
- Closing the app while its state could not be saved, for example because storage is full, no longer closes without a word. The first close, quit or reload is held, the error is shown again if you had dismissed it, and the app asks before it closes; a second close goes ahead. Before, the app showed the error as it closed, and the changes it could not save were lost.
- A tab no longer shows unsaved changes after an edit that changed nothing, such as an edit of a parameter, command or struct the tab no longer holds. Before, such an edit marked the tab unsaved and stored the app state again, though the plugin was unchanged.
- The Picture Manipulation template's Show, Move, Rotate, Tint and Erase operations put their picture call inside a function, such as `customShowPicture()`, that you call from a plugin command or a scene hook. Before, the call ran as the plugin loaded, when RPG Maker MZ has no game screen yet, so the game stopped at start with "Cannot read properties of null".
- The BGM Control template's Save and Restore operations put their call inside a function, such as `customBgmControl()`, even with Wrap in Function turned off. Before, the unwrapped call ran as the plugin loaded, when RPG Maker MZ has no game system yet, so the game stopped at start with "Cannot read properties of null".
- Saving an imported plugin with raw mode off writes code that loads in RPG Maker MZ when the file starts with a comment, such as a licence notice, before its code, or ends with its last plugin command. Before, the saved file closed its code block twice or read the plugin parameters twice, so the game could not load it. A plugin opened in an earlier version keeps the code it was read with: close its tab and open the file again before saving it with raw mode off.
- Opening a plugin puts all of its code in the Code tab, as the file has it, and a save with raw mode off keeps it. Before, the app guessed where the plugin's own code began: functions, hooks and commands before that place were missing in the Code tab, or a broken rest of them stood in it, and a save with raw mode off wrote a file without them, which RPG Maker MZ often could not load. For a file the app wrote, the Code tab still shows only your own code, as long as the lines above it are still ones the app writes; else it shows all of the code. A save with raw mode off writes those lines again, so a default value or a way of reading a parameter you changed there by hand is replaced. Saving such a file again and again no longer adds a marker comment each time.
- A plugin opened in an earlier version keeps the code it was read with: close its tab and open the file again, and check any plugin you saved with raw mode off. As before, a save with raw mode off puts the code inside a function, so a name that other plugins read from the top level of the file no longer reaches them. Code that needs non-strict JavaScript, such as a variable set without being declared or `this` in a plain function, can stop with an error there.
- A save with raw mode off no longer changes a text that spans several lines in your code, such as shader code in a template literal or a string continued with a backslash. Before, every further line of the text gained four spaces and a line of spaces lost them, so the game got a different text. A file an earlier version saved has the added spaces in its text already, and they stay until you remove them.
- After you choose a folder in **Open Project**, or open a project from the recent list, the next Open Project dialog starts in that folder's parent, instead of always beside the most recent project.
- **Open Project** finds the project when you pick a folder inside it, such as `js/plugins`: the picked folder or one up to two folders above it. A picked folder with no project there opens nothing and says so, without checking the folder as a project.
- The analysis view and the status bar name every plugin file the scan could not read and why, and a scan that fails says so, instead of reporting no conflicts for files that were never read.
- The Plugin Browser says when the project's plugins folder cannot be read, instead of showing an empty list.
- A fast second click on a file in the Plugin Browser no longer opens the file in a second tab.
- Starting the app while it is already open brings the open window to the front. Before, a second copy started beside the first, and each could overwrite the app state the other had saved.
- The template dialog's category list scrolls. Before, on a smaller window the last categories could not be reached with the mouse, and moving the keyboard onto one pushed the dialog's search box and panes out of view.
- The code preview's header keeps its title and each error and warning count on one line at any preview width; when the row is too narrow, the preview buttons move below the title. Before, at the default width the title broke over two lines, and in a narrower preview some buttons were cut off.
- The Close button of an open plugin's tab, in the sidebar and in the Plugin Browser, the star that adds a template to the favorites and the Copy ID button of the project data browser can be reached and used with the keyboard, and show while they have the focus. Before, they showed only under the mouse, so Tab passed the Close and Copy ID buttons by and stopped on a star nobody could see.
- Parameters can be imported, from a file, another plugin or a saved preset, into a plugin that has none yet: the toolbar shows with an empty list, with the buttons that act on parameters turned off. Before, the toolbar with the Import and Presets menus appeared only once the plugin had a parameter.
- While one plugin fades out for another, its fields and buttons take no clicks and no typing. If you were in one of them when you switched, for example with Ctrl+N, the focus moves to the selected tab of the plugin that follows, or to the first button when the analysis is shown. Before, text typed during the fade could end up in the next plugin, and the focus was then lost.
- **Diff** on a plugin you opened from a file and have not saved since compares with that file. Before, it compared with the copy the app read when it opened the file, so a change another program made to the file did not show.
- A project opens without waiting until the app has saved the list of project folders you opened. Before, both **Open Project** and the load that follows it waited for that save, so a disk that was slow to take the file kept the project from opening.
- Ctrl+W closes the plugin on screen, asking first when it has unsaved changes, and closes nothing while a dialog is open. Before, it closed the whole window. Ctrl+M no longer minimizes the window, F11 no longer fills the screen and, on Linux, Ctrl+Q no longer quits the app: these keys came from a menu the app never showed.
- Closing a plugin with a key, on its Close button or with Ctrl+W, moves the focus to a neighbouring tab, or to the welcome view when no plugin is left. Before, the focus was lost and the next Tab started again from the top of the window. The question about unsaved changes now names the plugin in the sidebar too, as it did in the Plugin Browser.
- A generated plugin whose file you rename keeps its parameters and commands: its code reads the plugin's name from its file. Before, the name was written into the code, so under another file name the game ignored every parameter you had set and every new call of its commands. The same holds for code raw mode adds to an opened plugin that does not name itself. Events made before the rename still call the old name, so choose the command again in them. The question before a save under another file name now comes only when your own code names the plugin in quotes, as an inserted command template does.
- Regular expressions, and a bracket without a partner, are easier to read in the dark code editor: both colours are lighter, so they stand out from the background as clearly as other small text.
- A plugin command you insert from a code template shows up in RPG Maker MZ's event editor: the app adds it, with its arguments, to the **Commands** tab, unless the plugin already has a command of that name. Before, the code registered the command but the plugin's header did not list it, so no event could call it until you added it by hand. The template's **Plugin Name** field now starts with your plugin's name.
- The editor stays usable in a narrow window. The code preview gets narrower first, and is hidden when it no longer fits beside the editor; close a side panel or make the window wider, and it comes back at the width you chose. The row of editor tabs scrolls when it is wider than the editor, and the divider moves from where you see it. Before, in the smallest window with the Plugin Browser and Project Data open, the preview covered the whole editor and no editor tab could be clicked.
- Closing Settings, the keyboard shortcuts or a list opened from the status bar gives the focus back to what had it before: the button, the field, or the menu the dialog was opened from. When that is gone, as with the startup message's **Open backups** button, the main view gets it. Before, the focus was lost and the next Tab started again from the top of the window.
- Renaming a command in the **Commands** tab also renames it where an inserted command template registers it. Before, the code kept the old name, and the app added a second, empty command under the new one, so events that called it did nothing.
- Typing a command name that starts with another command's name, such as `ShowAll` with a `Show` in the plugin, renames only the command you edit. Before, the code of the other command was renamed on the way and the two swapped their code. The same happened to two new commands that still had the same name.
- In the light code editor, brackets inside other brackets are a darker green and a bracket without a partner a darker red, so both are as easy to read as other small text.
- The Analysis view says **No dependency issues among the plugins read** while a plugin file could not be read. Before, it said **No dependency issues**, though nobody had checked that file.
- A plugin that needs another plugin, or should load before or after it, is no longer told that the other one was not found in the project when its file is there but could not be read. The Analysis view, its report and the status bar now say that the file could not be read, as a warning.
- Opening another project while the plugins of the one before are still being scanned no longer shows the findings of the first project under the name of the second. The project you open is scanned on its own, and until that scan ends no earlier findings are shown or exported.
- The Plugin Browser shows the plugins of the project that is open when you press **Refresh** and open another project before the list is back. Before, the list of the first project could arrive last, and the panel then stayed on loading and showed no plugins until you closed it and opened it again.
- With no plugin open, Ctrl+S and F5 do nothing, like their menu items, which are turned off then. Before, Ctrl+S saved an empty plugin nobody had made, as `NewPlugin.js` into the open project or through the save dialog, and F5 opened that plugin in a tab.
- The status bar says **Saved** only after a save, and an edit right after it takes the word away. Before, it also said so when you left a plugin with unsaved changes for a saved one, or closed it without saving, and after such an edit it stood beside **(modified)**.
- The status bar names no plugin while none is open. Before, it said **Plugin: NewPlugin** on the welcome screen and after you closed the last plugin.
- In the template dialog, the note that stands in for the code until you choose a template, the selected **Favorites** and **Recent** entries, and the number beside the selected entry are as easy to read as other small text.
- Warnings, errors, the "Dependencies OK" and "Saved" notes and the unsaved marks are readable in the light theme: in the status bar and the lists it opens, the Analysis view, the Plugin Browser, struct defaults, the template dialog and the buttons of messages, the offer to reload a plugin among them. Before, they had the pale colours made for the dark theme, amber on white at 1.6:1, where text needs 4.5:1. Grey text on a grey field in the light theme is darker too.
- In both themes, the red and blue marks of the Analysis view, its message about a failed scan, the error under a struct default, the note that a parameter has a description, and the text of a coloured button under the mouse have enough contrast to read.
- A screen reader reads the status bar's dependency entry as the words it shows, "Dependencies OK". Before, it had a name of its own that voice control could not match to them.
- The app checks a plugin's code at the language level RPG Maker MZ's engine reaches, the 2022 edition of JavaScript. Code with newer syntax, such as a `using` declaration or the `v` flag of a regular expression, counts as an error in the code preview, with its line and column, and a save or an export of it warns you that the game cannot run it. Before, any edition passed, so nothing told you that the game cannot run such code. The file is still written, except that raw mode cannot add parameters, commands or structs to an opened file with such code, as with any file it cannot read.
- The app no longer asks a Google server for a spelling dictionary when it starts. Before, it did so at each start until it had one, and did not tell you; the request held no text you typed. The spell checker is off, so misspelled words in text fields no longer get a red underline.
- The Message Window Mod template's top, middle and bottom positions, and the Choice Handler template with **Wrap Around Selection** off, build on what the game does instead of replacing it. Another plugin that changes the same thing, such as where the message window sits from left to right, keeps working when it stands above yours in the Plugin Manager. Before, its change was lost without a word. In a choice whose default is a number past the end of the list, the first press of Up now brings the cursor onto a choice. Before, it could stay out of sight for a few presses. Code already in a plugin stays as it is: to get this, delete the template's old code and insert the template again.
- The Message Window Mod template's **Custom position** moves the gold window that a message opens with `\$` out of the message window's way: to the top of the screen when there is room above the message window, else to the bottom if there is room there. With room at neither edge the two overlap. Before, the gold window went where the event's own position setting put it, so a message window placed at the top could cover it. Code already in a plugin stays as it is: to get this, delete the template's old code and insert the template again. With both in one plugin, the plugin does not load.

### Security

- The app loads from its own `app://` origin with file-protocol privileges off; editor workers run from bundled files.
- The page refuses script sinks that do not come from the app's own policies.

## [1.9.0] - 2026-11-19

### Added

- Each release carries a `SHA256SUMS` file to check the download against, and `sbom.cdx.json`, a list of the third-party packages inside the app. The release also holds signed records that its own build workflow made the exe from this repository; `gh attestation verify` checks them. The README's Quick start shows how.

### Changed

- The app is smaller and has less to unpack each time it starts: its window code ships minified, without the source maps.
- Under the hood, the build now fails on any break of a strict lint, type or dependency rule, and no rule is switched off for any file.
- Electron 45.2.1 → 45.3.1.

### Fixed

- The **MZ** mark in the title bar and the comments in the dark code editor are easier to read: their colours are a shade lighter in the dark theme, and the mark a shade darker in the light theme, so they stand out from their background as clearly as other small text.
- Opening a plugin file keeps a `*` at the end of a parameter or argument name, a display name, a description or a required asset. Before, that last `*` was cut off, so `Rank*` came back as `Rank` and a parameter named `*` was lost; saving the plugin again wrote the shortened text.
- Screen readers name each icon-only button by what it does: the title bar's minimize and maximize buttons, the panel close buttons, and the delete, details and remove buttons of parameter, command and argument rows, which also say whose they are. Before, each was announced as a bare "button". The maximize button reads "Restore" while the window is maximized. The type select of an argument or struct field row and a parameter card's selection checkbox are named too.
- Each field label is tied to the field it names: a screen reader announces the label with the field, and clicking a label puts the cursor in its field. The theme buttons and a struct's default fields are announced as named groups.
- Opening a plugin file keeps each parameter's default value as written. Before, a text parameter whose default looked like a number or a yes/no value was changed: `007` came back as `7`, `1.50` as `1.5` and `TRUE` as `true`, and saving the plugin again wrote the changed value. A number parameter still reads a plain number such as `3` or `-2.5` as a number, and a boolean parameter reads `true` and `false`.

## [1.8.2] - 2026-11-06

### Fixed

- In the template dialog, a field that holds a value of the wrong kind, such as a number in a text field or a list, is listed as an error on that field, instead of the template's check failing without a message.
- A saved note group whose folder, data or required field holds a value of the wrong type, such as a number for the folder, no longer stops the plugin code from being written: that field is left out and named in the report of saved data that could not be restored.
- Opening a plugin file whose header has a tag such as `@author` followed by a long run of spaces, or a project whose actor or item note has a long tag opened with `<` and never closed, no longer stalls the app.
- The Project Data Browser opens a project whose data files hold a name that is not text, such as a number; before, the panel failed.
- In the Project Data Browser, an actor or item whose note is not text, such as a number, no longer empties the whole actor or item list: that entry is shown with an empty note. An entry whose id is not a number now shows its place in the data file as its id, and a map whose parent map is not a number is read as having none.
- A project whose System.json holds a switch or variable list that is not a list, such as a number, or holds `null` instead of the game's settings, now opens with those switches or variables left empty; before, the project failed to load. A game title that is not text, such as a number, now reads "Untitled".
- Parameter, command and struct cards open and close from the keyboard: press Tab to reach a card, then Enter or Space. Screen readers announce whether a card is open. Clicking anywhere on a card's header still opens and closes it as before.
- Parameters can be moved up and down from the keyboard, not only by dragging: press Tab to reach a parameter's grip, then Alt+Up or Alt+Down moves the parameter one place, and the grip keeps the focus. Screen readers announce the parameters as a list.
- When the Save Preset dialog closes, whether you save, cancel or press Escape, the focus goes back to the **Presets** button instead of being lost, so you can carry on from the keyboard.
- The divider between the editor and the code preview can be moved with the arrow keys: press Tab to reach it, then Left or Right moves it. Screen readers announce its position and the width of the preview. Dragging it with the mouse works as before.
- The template inserter is announced to screen readers as a dialog named **Code Templates**. It takes the focus when it opens, keeps Tab inside it while open, and gives the focus back to the button that opened it when it closes. Escape and a click outside it still close it.
- A parameter preset can be saved under a name such as `toString` or `constructor`. Before, the app asked whether to overwrite a preset of that name even when there was none, and answering **Cancel** left the preset unsaved.
- When another project opens while the plugin browser is shown, the browser no longer lists the previous project's plugins while it reads the new project's list; clicking one of them tried to open a file the new project may not have.
- The template dialog's preview shows each line of code as it will be inserted. Before, a comment was shown at the start of its line, ahead of the code and the indentation before it, although the inserted code was right.
- In the Message Window Mod template's size mode, the Visible Lines setting now sets the message window's height, measured the way RPG Maker MZ measures its own 4-line window. Before, it was ignored.
- The Message Window Mod template no longer shows a Window Height field in size mode; the field never changed the window, whose height Visible Lines sets.
- In the Basic Plugin Command template, two arguments with one name, or an argument named like a JavaScript reserved word (such as `class`) or like a name the command's own code uses (`args`, `String`, `Number`, `JSON`, `console`), are listed as an error. Before, the template wrote code that RPG Maker MZ fails to load, or a command that fails when it runs.
- In the BGM Control template, Save Current BGM now saves the playing music and Restore Saved BGM plays it again where it stopped. Before, saving kept nothing and restoring stopped the game with an error.
- In the Audio Fade/Crossfade template, the crossfade and fade from silence now fade the new music in to its New BGM Volume. Before, it started at volume 0 and the fade kept it silent.
- In the Audio Fade/Crossfade template, Fade from Silence now plays the music named in its own BGM Filename field. Before, a New BGM Filename entered earlier for a crossfade took its place.
- In the Custom Text Code template, a code set to replace itself with text now does so in message text. Before, the code was never found, so its replacement never showed.
- In the Choice Handler template's style mode, the Window Opacity setting now holds each time choices are shown. Before, the choice window's own background setting replaced it as soon as the choices appeared.
- In the Message Window Mod template's background mode, the Custom color now fills the message window's background for every message. Before, it showed only on messages set to a Dim background.
- In the Message Window Mod template's background mode, the Custom color now covers the whole message window, as the Dim background does. Before, it stopped 4 pixels short of the window's right edge.
- In the template dialog, a required field whose saved value came back empty, such as a number that was saved as not a number, is listed as required. Before, the template's code failed without naming the field.
- In the template dialog, a drop-down field whose saved choice the template no longer offers is listed as an error on that field. Before, the template read it as one of its choices, and the Battle Event Hook template failed without a message.
- When a parameter's or command argument's default holds another kind of value than its type, as an imported parameter file or plugin can give it (such as the text 7 for a number, or the number 5 for a text), the plugin code now falls back to the default its header shows when RPG Maker MZ has no value for it. Before, it fell back to another value: 0 instead of 7, false instead of true, or the number 5 instead of the text 5. A location parameter's default is now used the same way; before, the code always fell back to map 0 at 0, 0.

## [1.8.1] - 2026-11-05

### Fixed

- In raw mode, saving a plugin that has two structs of one name is refused with a message naming the struct, and the editor shows the repeated name as an error; before, the save could write the second struct over the first one's fields in the file and still report success. **Add Struct** now names each new struct apart from the structs already there (`NewStruct`, `NewStruct2`, `NewStruct3`…), so a new struct no longer takes the name of the first one.
- With raw mode off, a command with two arguments whose names turn into the same name in the code, such as `foo-bar` and `fooBar`, no longer writes a plugin that RPG Maker MZ fails to load: each argument now gets a constant of its own in the command's code, and the editor shows such a pair as an error, as it already did for parameters.
- **Duplicate** names each copy apart from the parameters already there and from the other copies made in the same press (`speed_copy`, `speed_copy2`…); before, duplicating a parameter twice, or duplicating a copy, gave the copy the name of an existing parameter, and the next save wrote a plugin that RPG Maker MZ fails to load. A plugin that already holds two parameters of one name keeps showing that as an error until you rename one of them.

## [1.8.0] - 2026-11-02

### Upgrading from 1.7.x

- The app now keeps its own record of the project folders you chose with **Open Project** or confirmed opening; earlier versions kept none. So after upgrading, the first time you open each project from the recent projects list, the app asks whether to open that folder and says "The app has no record of this folder being chosen with Open Project or confirmed here." Choose **Open** if it is your project, or open it with **Open Project**; after that it opens straight away. A project on a network share is not asked about: open it once with **Open Project**.

### Security

- Requests from the app window to the main process, including the lines it writes to the app's log file, are accepted only from the app's own page, and a log line that is malformed or too large is refused.
- The logging library no longer adds a script of its own to every window the app opens; the app's page sends its log lines through the app's own preload script, which asks the main process nothing while the page loads.
- Saving, loading and listing plugins in a project works only on the project that is open, and a project opens only from a folder you chose with Open Project on this computer or confirmed opening when the app asked.
- A project folder on a network share opens only when you chose it with Open Project, and until then the app does not look it up or ask to open it: looking up a network folder can send your Windows sign-in to the computer that shares it.
- Reading a file by its path is limited to the open project's `js/plugins` folder and to files chosen in a file dialog during the session.
- Paths and file names the app reads or writes are refused when Windows would open something other than a plain file: a `:` anywhere other than right after the drive letter (it opens a hidden stream of the file), or a folder or file named as a device, such as `CON`, `NUL`, `COM1` or `LPT1`, with or without an extension.

### Fixed

- Pressing Enter at the end of Dependencies, Order After, Order Before or Required Assets, or Enter or "|" at the end of a struct field's select options, starts the next entry instead of being undone as you type, so typed entries no longer run together.
- In a parameter's select options, deleting the label after a "|" no longer deletes the "|" with it, so the next label you type stays apart from the value.
- A command argument of type Select, Struct or Array now has the fields its type needs, as a parameter's always did: the options of a select, the struct it holds, and the element type of an array (with its struct for an array of structs). Before, the plugin wrote a select with no options, a `struct` type naming no struct, and every array as an array of strings.
- A command argument's type list now offers every type a parameter's does: Select and Combo are separate types instead of one Select/Combo entry that always wrote a select, and Combo, Hidden, Map, Location and Icon are new.
- A struct field of type Combo now has an Options field like a Select field, and a struct field of type Array has an element type, so the plugin no longer writes an empty combo or every array field as an array of strings.
- A struct field's select options keep a label holding a "|", such as `a|b|c` (value `a`, label `b|c`), as a parameter's always did; before, the field showed the whole line while the plugin kept only `b`.
- A select option whose value holds a "|", such as one loaded from a plugin file, is shown with that "|" written as `\|` and is no longer split into another value and label as soon as you type in the options; type `\|` to put a "|" in a value yourself.
- Changing a parameter's type to Switch, Variable, Actor or Item with no project open no longer logs an error about its default value field in the developer console.
- In raw mode, a single parameter of a plugin file with no main annotation block can now be selected with its row's checkbox, so Export and Save Selection as Preset can copy out just the parameters you tick instead of all of them; the row's fields stay read-only.
- The Font Size setting can be typed anew: typing 18 no longer turns into 24 after the first digit. A size outside 10 to 24 is brought into that range when you leave the field or press Enter, and leaving it empty keeps the size it had.
- The hint saying why Raw, Diff, Reload from project, Insert Template or Insert Code is unavailable now shows when you hover the disabled button, and a screen reader reads it as the button's description; in raw mode the template dialog gives the read-only notice there instead of the field errors.
- A screen reader now reads out the field errors in the template dialog as they appear, and gives them as the reason the Insert Code button is disabled.
- The report after importing a parameter file names each field it dropped and the parameter it belonged to, instead of only counting them.
- Renaming a parameter or changing its type again updates the comment that names it in the plugin code.
- Renaming a parameter or command to a name holding `$'`, `` $` `` or `$&` no longer copies part of the plugin code into the code, and renaming a command to a name holding a quote or backslash updates its skeleton in the code.
- The close button on an open plugin in the plugin browser and the favorite star on a template card are separate controls instead of buttons nested inside the row's button, and the favorite star names the template it adds or removes.
- A text, file, select or combo parameter or command argument set to an empty value in RPG Maker MZ now reads as empty in the generated plugin instead of falling back to its default, and an array parameter or argument with no stored value reads its default instead of an empty list.
- A line break in a parameter, argument or command name, text, description or default no longer splits the plugin's annotation comment: it is written as a space, and the generated code now reads each parameter, argument, command and default exactly as RPG Maker MZ reads it from the header.
- Importing a plugin reads an annotation tag only where it starts a line, so an "@" word inside a description or help text no longer adds a parameter, command or argument or changes another tag's value.
- A line of plugin help text that starts with "@" is no longer read by RPG Maker MZ as a parameter or other annotation; it is written with an invisible zero-width space before the "@".
- Exporting a plugin, or saving it with no project loaded, to a file you choose now asks first when the plugin has commands and the file name is not exactly its name, or has parameters and the file name differs from its name in more than letter case, because RPG Maker MZ finds a plugin's commands by its exact file name and its parameters by its file name in any letter case; under another name they silently do nothing. It does not ask when the saved code never names the plugin in quotes. The question offers Cancel, Choose another file and Save anyway, and after Save anyway it does not ask again for that file until the app restarts. The Plugin Name hint of a plugin loaded from a file no longer suggests that Export makes a working copy under another name.
- The plugins.json entry and TypeScript declaration exports now include parameters nested under another parameter and use the names and defaults the plugin's header holds, the plugins.json entry writes an empty value instead of "undefined" for a parameter without a default, and the declaration file stays valid when the plugin's name or version, a parameter name or a command argument name holds a line break or other text that is not a plain name; a plugin name that is not a valid identifier is declared with each such character replaced by "\_", and one that is a reserved word, such as "delete", with "\_" after it. A plugin name or command name in letters outside English is now declared as it is. The plugins.json entry now includes a parameter named "\_\_proto\_\_". When the declaration file declares the plugin's name otherwise or leaves out a command's arguments interface, the export says so and how many, instead of reporting plain success.
- Importing a plugin whose header lines do not start with "\*" no longer reads the parameters and other tags after the help or description as part of that text too, so saving it no longer copies them into the help.
- The project dependency analysis reads a plugin's `@base`, `@orderAfter` and `@orderBefore` exactly as the plugin editor does: a mention in help text or an empty tag no longer shows as a missing dependency or a load-order error, and a value is the whole rest of its line.
- A parameter or struct field whose name holds a setting tag such as `@type` or `@default` gets a warning again: opening the plugin again ends the name before that tag and reads the rest as the parameter's settings.
- Opening or importing a plugin whose description is followed by a long run of blank lines, or whose code holds a long unbroken word such as a hex data string, no longer freezes the app for seconds.
- With Diff open, switching to another plugin's tab no longer shows the first plugin's saved file, kept copy or Choose file notice against the other plugin's code, and a tab with no saved version is no longer stuck in that diff.

### Changed

- Diff: when the saved file can't be opened automatically, the left panel shows the copy the app last read or wrote, or asks you to choose the file.
- Electron 41 → 45.
- An open dialog starts where you last opened that type of file, and a save dialog where you last saved that type, also after you restart the app; the first dialog of a type after a fresh install or the update from 1.7.0, and a dialog whose remembered folder no longer exists, can still start in Downloads, and a folder on a network share is remembered only until the app closes. Open Project starts in the folder that holds your most recent project while that folder exists. With a project open, saving, exporting or opening a plugin's `.js` file starts in the project's `js/plugins` folder, and exporting onto the plugin's own file there counts as saving it.
- The code editor is bundled with the app and no longer downloads anything at startup; the app works offline.

## [1.7.0] - 2026-10-23

### Upgrading from 1.6.x

- Plugin tabs imported in 1.6.x were saved without their file text. After upgrading, the code preview shows a warning on each one and raw mode refuses to save it until you open its project and click **Reload from project**, or the **Reload** button in the notice that opening the project shows, which names those tabs and the project folder.
- Plugin tabs saved in 1.6.x know their file but not what it held. Until one **Ctrl+S** of such a tab, Ctrl+S asks before replacing the file and Save All leaves it unsaved, listed as "cannot confirm the file is unchanged". Click **Overwrite** in that Ctrl+S prompt once; after that both save it as usual.

### Added

- Reload from project restores an imported plugin's file text. A tab with no unsaved edits takes the file as it is now; a tab with edits asks whether to replace them with the file or keep them.
- Opening a project offers one action that reloads every tab whose file text is not loaded and whose file is in that project, instead of one tab at a time, and then reports how many it reloaded, naming any it did not.
- **Settings > Data > Saved-state backups** lists the copies kept of saved data that could not be loaded, and exports each to a file or deletes it, so the next problem can be backed up too. The startup report and the full-storage message point there.

### Removed

- The app no longer checks GitHub for updates; download new versions from the Releases page.
- The "Required for deployment" checkbox on file and animation parameters; it never changed the generated plugin.

### Fixed

- Saved settings, layout, recent projects, template favorites and open plugins that cannot be read, in whole or in part, are now kept in a backup entry and reported at startup instead of being silently replaced. The report names each entry left out in plain words, such as one parameter of an open plugin tab, and says when no copy could be kept because an earlier one exists or storage is full. A full storage quota is reported once for each kind of saved data, and again if it fills up after a later save succeeds, instead of breaking every change, and the log counts the failed saves instead of logging an error for each.
- A saved plugin tab with a damaged detail, parameter, command or struct no longer crashes the editor at every start: the damaged entry is left out and named in the startup report, and the saved data is backed up. Saved parameter presets get the same check on every start.
- Closed plugin tabs no longer leave saved dirty flags and file paths behind in stored state.
- Imported plugins stay in raw mode after a restart and keep their file text, so the app no longer regenerates an imported plugin's code without asking.
- Saving an imported plugin in raw mode writes an unedited UTF-8 file back byte-for-byte, keeps CRLF line endings and the byte order mark, rewrites only the annotation blocks that changed, and adds code only for parameters and commands added since loading.
- Plugins with CRLF line endings, a Japanese block before the main block, or command text written before the arguments are read correctly.
- Translated struct blocks (`/*~struct~Name:ja` and the like) are read as translations of their struct instead of as extra structs.
- Raw mode keeps the `@require` and `@noteRequire` lines of an imported plugin when it rewrites a block.
- Opening a plugin with a long run of spaces after a "custom code" or "main logic" comment no longer freezes the app.
- Opening a plugin whose help text or a parameter, argument, parent or required-asset entry contains a long run of spaces or blank lines no longer freezes the app.
- An empty `@default`, `@desc` or similar tag in an imported plugin no longer takes the next line as its value.
- Changing the type of a parameter in an imported plugin now changes it in the saved file.
- Help text and plugin descriptions written as the last tag of an annotation block are no longer read as empty.
- Parameters and arguments named `params`, `args`, `eval` or `arguments` no longer produce a plugin that fails to load.
- Raw mode reads an imported plugin as JavaScript to place the code for added parameters and commands. Plugins whose IIFE ends with `}());`, that hold a quote in a regular expression, read their parameters through `JSON.parse` or across lines, or already use an added parameter's name no longer fail to load after such a save, and a block after `'use strict'` is no longer garbled.
- Raw mode refuses to save code additions to a plugin that is not valid JavaScript, and any save whose result would not be valid JavaScript, with a message naming the file.
- Code raw mode adds for new parameters of a plugin without an IIFE now sits in a block, so its names no longer clash with another plugin's and stop the game from loading.
- The code preview's warning and error banners and validation messages have readable contrast in both themes, and screen readers announce the banners.
- On Linux, the save dialog asks before replacing an existing file, as it already did on Windows and macOS.
- Saving no longer replaces a file without asking: the app asks first when the file is not the one that tab last opened or saved (for example a second new plugin named NewPlugin), changed on disk, or would stop compiling; Cancel is the default.
- A save that fails part-way, for example on a full disk, leaves the file as it was instead of cut short. A file locked for a moment by antivirus or the search indexer on Windows no longer fails the save.
- Ctrl+S without a loaded project opens a save dialog instead of doing nothing. The dialog starts at the file the plugin was last saved to, and once a file is chosen, later Ctrl+S presses in the same session save there without asking.
- Edits made while a save is in progress keep the plugin marked unsaved.
- Closing the window with the title-bar button, Alt+F4 or the taskbar now asks when any open plugin has unsaved changes; Cancel is the default in every prompt that would discard work.
- Undo or redo after saving marks the plugin unsaved.
- Each edit is its own undo step: the first Ctrl+Z after an edit undoes that edit, and Ctrl+Shift+Z applies it again. Before, the first Ctrl+Z left the plugin as it was, and an edit that kept the custom code the same length, or changed only a parameter's display name or limits or a command's display name, was undone together with the edit before it.
- Save All saves plugins one at a time and names the plugins it did not save, grouped by reason, and each save that failed with its error, and counts unsaved tabs with no plugin name, in a report that stays up for 10 seconds; a refused save's message stays up as long.
- A project that fails to load now shows a message naming the folder and the reason.
- Error messages from loading, reading, saving and exporting show the reason alone, without the internal "Error invoking remote method" prefix, and error notifications stay up for 10 seconds.
- Notifications that stay until dismissed or carry a button are no longer pushed out by newer ones, and a notification stops counting down while the pointer is over it or focus is inside it.
- A plugin loaded from a file is always saved back to that file: its Plugin Name, which is the file name, is read-only, so renaming it can no longer write a second file while Reload from project keeps reading the first. A line under the name says so and points to Export for a copy under another name.
- Reload from project asks first when the tab was read from another project and the app knows which file the tab came from, instead of silently attaching the open project's copy of the plugin.
- A plugin or `.mzparams` file that is not UTF-8 is refused when opened, reloaded, imported into Parameters or compared in the diff view, with an error naming the file and asking to convert it to UTF-8, instead of being read with its non-UTF-8 text replaced and then saved that way.
- In raw mode, a plugin file with no main annotation block (`/*:` or `/*:en`) has its header editors (Meta, Parameters, Commands, Structs) read-only with a notice saying why, instead of taking edits that could never be saved. Select All, Export and Save Selection as Preset still work on all of its parameters together; single parameters cannot be selected.

### Changed

- In raw mode the Code tab, template inserter and localized description and help fields are read-only, and saving an imported plugin with raw mode off asks first. Save All lists such a plugin as not saved until a Ctrl+S save of it has been confirmed.
- Export always asks where to save, also when a project is loaded. With a project loaded it writes a copy: the plugin stays marked unsaved and Ctrl+S still saves it into the project. The message after an export names the file written.

## [1.6.1] - 2026-10-21

### Security

- Text entered in a plugin field or in a code template's options, or loaded from a `.mzparams` file, can no longer end a comment or string in the generated plugin or in the code a template inserts and run as code; the descriptions in the `.d.ts` export are covered too.
- The code template dialog checks a template's options before showing its code, and options written directly into code accept only what fits there; while an option is invalid the dialog lists the problem instead of the code and inserts or copies nothing. 25 of the 36 templates now ask for their required fields before they show code.
- Line breaks and hidden line separators in command and parameter names can no longer end a comment in inserted code snippets; generated strings write those separators as escapes.
- Saving to a file path now requires that path to have been chosen in a save dialog during the session.
- File paths are checked segment by segment; `..` segments, device-namespace paths (`\\?\`, `\\.\`) and drive-relative paths are rejected.
- A drive or filesystem root can no longer be used as a project folder.
- Electron is updated to 41.10.7, which fixes eight published Electron security advisories.

### Fixed

- Folders and files with `..` inside a name (for example `My..Game`) can be opened and saved.
- Parameters loaded from a `.mzparams` file with an empty minimum, maximum or decimals value no longer produce `@min null`, `@max null` or `@decimals null`.
- The struct default editor no longer writes an internal placeholder into the default when an empty-value option is chosen.
- `@requiredAssets` as the last annotation line keeps its last entry on import.
- Save All reports failures instead of dropping them, and saving many plugins re-renders once.

### Changed

- Importing a `.mzparams` file skips fields of the wrong type and unknown keys, and lists what it skipped.
- The preview warns when a field's text contains `*/` or a word starting with `@` that MZ would read as a tag.
- A translation whose language code holds anything other than letters and underscores is left out of the generated plugin, and the preview reports it.
- The app package no longer contains test files, documentation or libraries the app does not load.
- Electron 40 → 41.

### Removed

- The "Req" checkbox on note parameters, which had no effect.
- The "MZ Documentation" link in the template dialog; its pages no longer exist.

## [1.6.0] - 2026-04-19

### Added

- **Plugin Browser panel** — new 288px side panel for projects with many plugins (50+). Toggled via a `List` icon in the sidebar or **Ctrl+Shift+E**. Replaces the cramped bottom icon list that became unusable past ~10 plugins. Features: filename search, filter (All / Open / Dirty / Errors), sort (file order or A–Z), per-row status glyphs (error / warning / dirty dot), hover-to-close for open plugins, active-plugin highlight, and a footer summary (`N total · X dirty · Y errors`).
- **`@type location`** support — official MZ map+coordinate picker. Added to parameter-type dropdown under "Game Data", parsed from imported plugins, and emitted with a JSON default (`{"mapId":"0","x":"0","y":"0"}`) in the IIFE body.
- **`@requiredAssets` annotation** — plugin-level meta field for assets preserved during MZ's "Exclude unused files" deployment. New MetaEditor textarea (one asset path per line); generator emits one `@requiredAssets` line per entry; parser extracts them on import.
- `tests/templates-output.test.ts` — 10 regression tests covering the six template bug fixes (save-load, input-handler, method-alias, battle-system, message-system, plugin-commands).
- 24 new generator/validation/shortcut tests covering struct-array deep-parse, number[]/boolean[]/ID[] element coercion, nullish boolean defaults, reserved-word camelCase sanitization, identifier collision detection, `@requiredAssets` round-trip, `@type location` round-trip, comment-aware command dedup, and the Ctrl+Shift+E plugin-browser shortcut.

### Fixed

- **Struct-array parser now deep-parses correctly** — MZ double-encodes `struct<X>[]` as a JSON array of JSON strings. The generator previously emitted `JSON.parse(accessor || '[]')`, leaving each element as a string (so `arr[0].x` silently returned `undefined`). Now emits `.map(s => JSON.parse(s))` for struct arrays.
- **Number/ID arrays now coerce their elements** — `number[]`, `actor[]`, `variable[]`, etc. now emit `.map(Number)` so arithmetic works; `boolean[]` emits `.map(v => v === 'true')`.
- **Boolean `@default true` no longer silently becomes `false`** — the previous `accessor === 'true'` returned `false` when the param key was absent from `params` (edge case: plugin added but never opened in Plugin Manager). Now nullish-coalesces to the declared default.
- **`camelCase()` no longer emits invalid JS identifiers** — a parameter named `class`, `default`, `return`, `123abc`, etc. previously produced `const class = ...` (strict-mode SyntaxError on plugin load). Sanitizer now suffixes `_` on reserved words and prefixes `_` on digit-start names.
- **`validatePlugin` detects post-transform identifier collisions** — two differently-named parameters that camelCase to the same identifier (e.g., `foo-bar` and `foo_bar`) now surface as a hard error rather than silently producing duplicate `const` declarations.
- **Command dedup no longer false-matches commented-out examples** — doc comments referencing `registerCommand(...)` previously suppressed generation of the real command body. A new `stripCommentsOnly()` helper masks comments while preserving string literals before the substring check.
- **save-load template warns about non-persistent storage** — `Game_Actors` and `Game_Map` are no longer silently offered as "just another option": dropdown labels mark them as non-persistent, and generated code includes a prominent WARNING comment explaining that properties set in `initialize()` will be lost on save reload / map change.
- **input-handler template no longer collides across plugins** — the global-key handler method is now key-scoped (`updateGlobalKeyInput_Q`, `updateGlobalKeyInput_Tab`, etc.) so two plugins each hooking a different key don't clobber each other's `Scene_Base.prototype.updateGlobalKeyInput`.
- **method-alias replace-without-call emits a prominent WARNING** — for predicates like `Game_Battler.canMove`, `Game_Action.canUse`, etc., silently returning `undefined` breaks MZ logic. The placeholder now includes a multiline warning + a TODO naming the specific method.
- **battle-system damage multiply is sign-preserving** — the old `Math.floor(value * m)` over-healed by 1 point for healing skills (where `value` is negative). Now emits `value >= 0 ? Math.floor(value * m) : Math.ceil(value * m)`.
- **message-system custom escape code regex has a word boundary** — the no-parameter `replace` path previously emitted `/\\X/gi`, which would match `\XY`, `\XX`, etc. Now adds `(?![A-Za-z])` so only single-character escape codes match.
- **plugin-commands async callback uses per-interpreter state** — the previous module-scope `let _XPending = false` collided when two parallel events fired the same async command concurrently. Now stores the pending flag on the invoking `Game_Interpreter` instance.

### Changed

- **`@require 1` emission dropped** — the official MZ annotation reference marks `@require` as discontinued (MV-era). The UI checkbox remains (faded) but no longer affects output: the generator no longer emits `@require 1` on file/animation parameters or command args.
- **`@noteRequire 1` emission dropped** — not part of the official MZ annotation reference (only `@noteParam`, `@noteType`, `@noteDir`, `@noteData` are documented). Parser still reads the legacy tag for back-compat.
- **`@type text` marked as MV-legacy** in the parameter-type dropdown — the canonical MZ multi-line type is `multiline_string` (mapped to `note` internally). `text` still parses and emits for compatibility.
- **Generated command stubs drop the `console.log(...)` line** — every generated `PluginManager.registerCommand` callback previously shipped a `console.log('X called with:', { args })` stub that survived to production. Replaced with an inline comment naming the parsed args.
- **Sidebar plugin list moved to the new panel** — the cramped icon-rail `.js` file list was removed (replaced by the Plugin Browser). The sidebar rail is now just: Open Project / New Plugin / [open-plugin tabs] / Plugin Browser / Project Data Browser / Settings / Shortcuts.
- `lucide-react` 1.7.0 → 1.8.0 (safe minor; icon additions, no breaking changes).
- Release-workflow retention policy: keep latest 2 releases (was 3).
- Parameter-type count: 28 → 29 (added `location`).
- Test count: 572 → 606 (+34 tests across generator, validation, mz-annotations, templates-output, and shortcuts).

### Removed

- `uuid` and `@types/uuid` as direct dependencies — never imported in source, tests, or tools. The project uses `crypto.randomUUID()` exclusively. Eliminates dead-dep attack surface and avoids a forced Node-20+ upgrade on uuid's v14 bump (which introduced breaking changes we would have had to work around for no benefit).

## [1.5.0] - 2026-03-29

### Added

- **Grouped Parameter Type Dropdown** — 6 logical groups (Basic, Text, Lists, Game Data, Files, Structure) with inline descriptions
- **Progressive Disclosure** — advanced parameter fields collapsed by default, auto-expand when populated
- **Inline Parameter Name Validation** — real-time error feedback for empty, invalid, and duplicate names
- **Drag-and-Drop Target Indicators** — visual border + background highlight on drop target during parameter reorder
- **Actionable Welcome Screen** — "New Plugin" card on the landing page for immediate onboarding
- **Copy ID Button** — one-click ID copy on project browser items (actors, items, switches, etc.)
- **Template Category Persistence** — last-selected template category remembered across opens
- **Save All (Ctrl+Shift+S)** — save all dirty open plugins in parallel with toast summary
- **Toggle Preview (Ctrl+B)** — collapse/expand the code preview panel
- **Command Name Collision Warning** — warns when command names shadow MZ built-in commands (29 names)
- **Settings Reset to Defaults** — one-click button to restore all settings
- **Export Format Descriptions** — explanatory text for each export option
- **Accessibility** — aria-labels on sidebar, status bar, and toast notifications; aria-live regions for dynamic content
- Per-plugin dirty/saved/rawMode state tracking — switching tabs preserves unsaved indicators and raw mode toggles
- `generatePluginOutput()` facade for unified raw/generated code switching
- `MemoizedParamRow` wrapper for stable ParameterCard callback bindings
- `eslint-plugin-react-hooks` with `rules-of-hooks` (error) and `exhaustive-deps` (warn)
- `consistent-type-imports` ESLint rule (error) — enforces `import type` syntax
- 14 new tests: plugin-store (6), ui-store (3), plugin-output (3), toast-store (2) — 411 total

### Fixed

- **Security**: `assertSafeProjectPath()` added to all 16 project IPC handlers (was missing)
- **Security**: `assertSafeFilename()` now enforces `.js` extension for plugin directory writes
- **Security**: Dev CSP `ws:` restricted to `ws://localhost:*` (was open to any host)
- **Security**: `shell.openExternal` uses normalized `parsed.href` instead of raw URL
- Raw mode new-parameter detection now checks both `params['name']` and `params["name"]` (fixes duplicate declarations)
- Raw mode new-command detection now checks all 4 quote combinations including `PLUGIN_NAME` + double-quote (fixes duplicate registrations)
- History fingerprint now content-aware (parameter renames, type changes, and edits are properly captured in undo history)
- `closePlugin` history cleanup race condition — cleanup now fires before state switch
- `historyStore.clear()` now resets `activePluginId` to null
- `OptionsEditor` local state now syncs on external option changes (undo, preset apply)
- `findBlockEnd` escaped backslash handling (`\\` before quote no longer incorrectly treated as escape)
- `scanDependencies` now called explicitly after `setAllGameData` (removed fragile `setTimeout(0)` ordering)
- `setDebugLogging` guarded with `window.api` check for test environments
- `.md` and `.d.ts` added to `ALLOWED_EXTENSIONS` (README and TypeScript declaration exports were broken)
- Toast eviction timer cleanup prevents stale timer fires
- SettingsDialog ref capture in useEffect cleanup
- 6 npm audit vulnerabilities resolved (flatted, minimatch, picomatch)

### Changed

- **TypeScript**: `noImplicitAny: true` enabled in both web and node tsconfigs
- **ESLint**: `no-unused-vars` upgraded from warn to error, `no-non-null-assertion` added as warn, `no-console` added as warn
- Status bar abbreviations expanded and font size bumped for readability
- Raw mode toggle relabeled with clearer on/off states
- Sidebar divider widened to 6px for easier grab targeting
- Shared types moved to `src/shared/types/` as canonical location (renderer re-exports, main/preload import directly)
- `env.d.ts` imports `API` type from preload instead of redeclaring all interfaces
- `generateParamParser`/`generateArgParser` unified into shared `generateAccessorParser`
- `parseProject` reads `System.json` once (was 3 times per call)
- Monaco `options` memoized in CodeEditor, CodePreview, and DiffView
- Store selectors narrowed: CodeEditor subscribes to `customCode` only, MetaEditor to `meta`, StatusBar to `meta.name`
- ProjectBrowser filter calls wrapped in `useMemo`
- ParameterCard wrapped in `React.memo` with stable callback bindings
- `rawSource` stripped from history entries to reduce memory retention

## [1.4.2] - 2026-02-28

### Added

- **Struct Default Value Editor** — inline form renders struct fields as type-appropriate inputs (number, boolean toggle, select, text) when editing struct parameter defaults
- **Struct Default Validation** — real-time JSON validation with green/yellow/red status indicator in the editor, plus warnings in the plugin validation panel for invalid struct defaults
- "Fill from struct defaults" button populates struct default from each field's own `@default` value
- Generator now uses the struct default as `JSON.parse()` fallback instead of empty `'{}'`
- **Structured Logging** — `electron-log` integration across main and renderer processes with file + console transports
- Debug logging toggle in Settings > Editor > Diagnostics
- "Open Log Folder" button for easy access to log files
- App lifecycle logging (startup, version, platform)
- IPC handler logging (plugin save/load, project open, header scan, dialogs)
- Auto-updater lifecycle logging
- Staggered welcome screen entrance and shimmer loading skeleton
- Ambient background gradient, sidebar hover glow, and focus panel glow
- Toast notifications, dirty pulse, save flash, and validation badge bounce
- 33 new tests (281 total across 13 test files)

### Fixed

- Dialog positioning — Settings and Keyboard Shortcuts dialogs now appear centered instead of offset to bottom-right (framer-motion inline transforms were overriding CSS centering)

### Changed

- All `console.error`/`console.warn` calls replaced with structured `log.error`/`log.warn`
- Animation architecture: Framer Motion for enter animations, CSS `data-[state=closed]` for Radix dialog exit
- `MotionConfig reducedMotion="user"` wraps app root for accessibility
- Toast progress bar uses pure CSS animation instead of React state polling
- Regenerated THIRD_PARTY_LICENSES.md (235 production dependencies)

## [1.4.1] - 2026-02-20

### Added

- App icon — puzzle-gear-braces design for window, taskbar, and build output
- Automatic cleanup of old GitHub releases (keeps latest 3)

### Changed

- Windows build switched from NSIS installer to portable exe for simpler distribution

## [1.4.0] - 2026-02-19

### Added

- **Plugin Conflict Detector** — scans project plugins for prototype method overrides and flags conflicts when 2+ plugins override the same method
- **Analysis View** — dedicated Editor/Analysis view switch with Overview (stats), Conflicts (severity-sorted with plugin chains), and Dependencies (existing report) cards
- Loading spinner during initial plugin analysis scan
- 36 new tests for conflict detection (239 total across 10 test files)
- `combo` parameter type — editable dropdown with free-text fallback
- `icon` parameter type — icon index picker (MZ shows icon sheet browser)
- `map` parameter type — map ID picker referencing MapInfos.json
- `hidden` parameter type — invisible parameter for internal use
- `@require` flag on `file` and `animation` parameters for deployment packager
- `@orderBefore` support — counterpart to `@orderAfter` for load ordering
- `@noteParam` / `@noteType` / `@noteDir` / `@noteData` / `@noteRequire` annotation group for deployment
- Note Parameters section in MetaEditor for managing `@noteParam` groups
- New parameter types available as array element types (combo, icon, map)
- 31 new tests for MZ annotations, dependency analyzer `@orderBefore`, and generator (203 total across 9 test files)

### Changed

- Override extraction logic moved to shared module (`src/shared/override-extractor.ts`) — eliminates regex duplication between main and renderer processes
- `camelCase()` rewritten to preserve existing camelCase in variable names (e.g., `myCombo` stays `myCombo`, not `mycombo`)
- Raw mode now injects parsing code for new parameters added via the UI
- Raw mode now injects `registerCommand` calls for new commands added via the UI
- Raw mode now adds new `/*~struct~` blocks for structs added via the UI
- `extractHeaderPreamble()` regex updated with 6 missing MZ annotations
- Dependency analyzer handles `@orderBefore` reverse edges
- IPC header scanner extracts `@orderBefore` entries

### Fixed

- `camelCase()` destroying variable names (e.g., `myCombo` → `mycombo`, `_hidden` → `Hidden`)
- Pipe character `|` being eaten in combo options textarea (round-trip parsing issue)
- Raw mode not generating code for new parameters, commands, or structs
- Load-order validation not considering `@orderBefore` reverse dependencies

## [1.3.0] - 2026-02-16

### Added

- Bulk parameter operations: multi-select toolbar with Select All, Duplicate, Delete, Export, Import, and Presets
- Parameter I/O module for `.mzparams` file format (serialize, deserialize, duplicate with shape validation)
- Parameter presets: save, apply, delete, and clear presets in Settings > Data tab
- Import picker dialog: browse project plugins and select individual parameters to import
- DropdownMenu UI component (shadcn/Radix)
- 18 new unit tests for parameter I/O (172 total across 8 test files)

### Changed

- Raw mode auto-enabled for imported plugins (was manual toggle)
- Diff view always uses raw mode output for imported plugins (shows meaningful metadata changes, not full regeneration noise)
- `generateRawMode()` rewritten to replace MZ comment blocks in-place instead of reconstructing from parts
- `ScannedPluginHeader` consolidated to single shared definition in `ipc-types.ts`

### Fixed

- Raw mode losing code body when plugin contained `*/` in code (replaced `lastIndexOf` with forward block parsing)
- Raw mode dropping header preamble (license, version history, social links) from imported plugins
- Stale `selectedIds` after individual parameter delete via per-card trash button
- `scanDependencies` could run concurrently (added `isScanning` guard)

## [1.2.0] - 2026-02-15

### Added

- Auto-generate help text for plugin documentation (sparkles button in MetaEditor)
- Plugin dependency analysis: scans `@base` and `@orderAfter` headers across project plugins
- Dependency health badge in status bar (green/yellow/red) with clickable issues dialog
- Sidebar load-order number badges, warning dots, and issue tooltips for project plugins
- Available plugin names hint toggle in MetaEditor below Dependencies/Order After fields
- Cycle detection (DFS 3-color), missing dependency, and load-order violation checks
- Plugin Dictionary: analysis pipeline studying 206 example plugins with popularity-weighted class/method sorting in template inserter
- 154 tests across 7 test files (auto-documentation, dependency analyzer, plugin analysis, parser, generator, validation)

### Changed

- IPC header scanner targets `/*:` MZ annotation block instead of first `/*...*/` comment block
- `@orderAfter` missing targets are warnings, not errors (soft hints vs hard dependencies)

### Fixed

- Header scanner skipping dependencies when plugin has a license comment before the MZ annotation block
- Sidebar tooltip newlines not rendering (multiple issues ran together into one line)
- Load-order deduplication when a dependency appears in both `@base` and `@orderAfter`
- Validation warnings panel now collapsible (was showing count but no detail list)

## [1.1.1] - 2026-02-15

### Added

- Dark/light theme toggle with full CSS variable support and Monaco editor theme sync
- All MZ database types in Project Browser (skills, weapons, armors, enemies, states, animations, tilesets, common events, classes, troops)
- Validation for unused structs, orphaned parent references, and unimplemented commands
- Auto-update checking with status bar notification (GitHub Releases integration)
- Keyboard shortcuts panel (F1) and new bindings (Ctrl+S/N/O/1-5, Ctrl+,, F5)
- Raw mode for imported plugins (metadata-only editing preserves code body verbatim)
- Diff view comparing generated output vs. saved file
- Export formats: README, plugins.json entry, .d.ts type declarations, bundle export
- Vitest testing infrastructure with 67+ tests covering parser, generator, and validation

### Changed

- Stores split into individual files for maintainability
- IPC channels use typed constants (shared between main/preload/renderer)
- Extended game data loading uses generic helper (reduced boilerplate)
- Settings dialog and shortcuts panel lifted to App-level state management

### Fixed

- (none)

## [1.1.0] - 2026-02-07

### Added

- Monaco editor for custom code with MZ-specific autocomplete (28 globals, 139 classes, 4 snippets)
- Auto-generated code skeletons for commands and parameters
- Settings panel (editor font size, word wrap, minimap, line numbers, default author)
- Template favorites and recently used tracking
- Contextual tooltips on field labels
- Doc URL links for all 36 templates

## [1.0.0] - 2026-02-07

### Added

- Initial release
- Visual plugin builder with parameter, command, and struct editors
- 36 code templates across 14 categories
- Project browser for MZ game data (switches, variables, actors, items, maps, plugins)
- Live code preview with Monaco editor
- Plugin import/export (parse existing .js plugins)
- Multi-plugin tabs with unsaved changes tracking
- Undo/redo with 50-entry history
