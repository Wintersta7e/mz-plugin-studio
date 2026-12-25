# Upgrade notes

What to do when you move to a newer version of MZ Plugin Studio. Find the version you use now and read
that section and every section above it.

## From 1.9.0 or earlier

Close the old version before you start the new one. On its first start, the new version copies your open
plugins, settings and layout to a new place. This happens once.

If you open an old version again later, it shows everything as it was before the upgrade. Changes you make
in the new version are not copied back.

A plugin made elsewhere that is still open from the old version may show only a part of its code. Close its
tab and open the file again before you save it with raw mode off, or the save leaves out the rest. If you
changed something in that tab, copy your changes first: closing the tab drops them.

In the generated code, the constant of a parameter now keeps letters other than A to Z. Older versions
left them out:

| Parameter | Constant before | Constant now |
| --------- | --------------- | ------------ |
| `HP倍率`  | `hP`            | `hP倍率`     |
| `Größe`   | `grE`           | `größe`      |
| `速度`    | `unnamed`       | `速度`       |

An open plugin that the new version takes over from the old one still has the old name in its code. When you
save a plugin you made in the app, or an opened one with raw mode off, the game then stops at that code with
an error such as `hP is not defined`.
Before you save such a plugin, change the old name to the new one in the **Code** tab. The code preview
shows the new name in the line that reads the parameter.

A plugin file that you open in the new version needs no change: its code comes with the constants it uses.

## From 1.7.x or earlier

The app now remembers which project folders you have chosen yourself. The first time you open a project
from the recent projects list, it asks whether to open that folder. If it is your project, choose
**Open**. After that it opens without asking.

[Loading a Project](./USER_GUIDE.md#loading-a-project) in the User Guide explains which folders the app
trusts.

## From 1.6.x

- Version 1.6.x did not remember the full text of the plugin files you opened, and raw mode needs it to save.
  Your files are not affected. Open the project, then click **Reload** in the notice that names the plugins,
  or **Reload from project** in each tab.
- **Save All** skips plugins that were last saved in 1.6.x. Press **Ctrl+S** once in each of them and
  confirm that the file may be replaced.

[Upgrading from 1.6.x](./USER_GUIDE.md#upgrading-from-16x) in the User Guide has the details.
