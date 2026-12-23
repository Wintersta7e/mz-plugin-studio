/*:
 * @target MZ
 * @plugindesc Output rows
 * @author Example Author
 * @version 1.0.0
 * @url https://example.invalid/rows
 *
 * @param Label
 * @desc Text to show.
 * @type string
 * @default Hello
 *
 * @param Pair
 * @desc Two values.
 * @type struct<Pair>
 * @default {"a":"b"}
 *
 * @command Show
 * @desc Shows the label.
 *
 * @command go
 * @text Go
 * @desc Goes.
 *
 * @command stop
 * @text Stop
 * @desc Stops.
 *
 */

/*~struct~Pair:
 * @param a
 * @text A
 * @type string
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
    })('Fixture_Rows');

    // Parse plugin parameters
    const params = PluginManager.parameters(PLUGIN_NAME);

    const label = params['Label'] ?? 'Hello';
    const pair = JSON.parse(params['Pair'] || '{"a":"b"}');

    // Register plugin commands

    PluginManager.registerCommand(PLUGIN_NAME, 'Show', function(args) {

        // TODO: Implement command logic
    });

    // ========== Custom Plugin Code ==========
    const u = 'a//b'; PluginManager.registerCommand(PLUGIN_NAME, 'go', function () {})
    const re = /a\/*b/
    PluginManager.registerCommand(PLUGIN_NAME, 'stop', function () {})
    /* end */

})();