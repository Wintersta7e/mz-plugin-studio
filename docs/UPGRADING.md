# Upgrade notes

What to do when you move to a newer version of MZ Plugin Studio. Find the version you use now and read
that section and every section above it.

## From 1.9.0 or earlier

Close the old version before you start the new one. On its first start, the new version copies your open
plugins, settings and layout to a new place. This happens once.

If you open an old version again later, it shows everything as it was before the upgrade. Changes you make
in the new version are not copied back.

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
