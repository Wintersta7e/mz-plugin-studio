/*:
 * @target MZ
 * @plugindesc Underscore-prefixed fixture plugin left out of the plugin list.
 * @author Example Author
 * @url https://example.invalid/_Fixture_Ignored
 *
 * @param Level
 * @desc Detail level of the draft.
 * @type number
 * @min 0
 * @max 3
 * @default 1
 *
 * @param Note
 * @desc Reminder kept with the draft.
 * @type string
 * @default Draft
 *
 * @param Size
 * @desc Size of the draft window.
 * @type struct<Size>
 * @default {"width":"240","height":"120"}
 *
 * @command Ping
 * @desc Writes the note to the log.
 *
 * @arg times
 * @text Times
 * @desc How often the note is written.
 * @type number
 * @default 1
 *
 * @command AddedCommand
 * @text Added Command
 * @desc Added command
 *
 * @help
 * _Fixture_Ignored.js
 * 
 * A disabled draft. Its file name starts with an underscore.
 */

/*~struct~Size:
 * @param width
 * @text Width
 * @type number
 * @default 240
 *
 * @param height
 * @text Height
 * @type number
 * @default 120
 */

(() => {
    'use strict';

    const params = PluginManager.parameters('_Fixture_Ignored');
    const level = Number(params['Level'] || 1);
    const note = String(params['Note'] || 'Draft');
    const size = JSON.parse(params['Size'] || '{}');

    PluginManager.registerCommand('_Fixture_Ignored', 'Ping', args => {
        for (let i = 0; i < Number(args.times || 1); i++) {
            console.log(note, level, size.width, size.height);
        }
    });

    const PLUGIN_NAME = ((fallback) => {
        // The name of this file, so that renaming the file breaks nothing
        try {
            const [url] = document.currentScript.src.split('#')[0].split('?');
            const file = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
            return file.length > 3 && file.endsWith('.js') ? file.slice(0, -3) : fallback;
        } catch (e) {
            return fallback;
        }
    })('_Fixture_Ignored');
    // --- New commands (added by MZ Plugin Studio) ---
    PluginManager.registerCommand(PLUGIN_NAME, 'AddedCommand', function(args) {

        // TODO: Implement command logic
    });
    // --- End new commands ---

})();
