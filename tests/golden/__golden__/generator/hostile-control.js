/*:
 * @target Safe
 * @plugindesc Safe
 * @author Safe
 * @version Safe
 * @url Safe
 * @base Safe
 * @orderAfter Safe
 * @orderBefore Safe
 * @noteParam Safe
 * @noteType Safe
 * @noteDir Safe
 * @noteData Safe
 * @requiredAssets Safe
 *
 * @param Safe
 * @text Text Safe
 * @desc Safe
 * @type Safe
 * @option Option Safe
 * @value Value Safe
 * @default Safe
 * @parent Safe
 *
 * @command Safe
 * @text Text Safe
 * @desc Safe
 *
 * @arg Safe
 * @text Text Safe
 * @desc Safe
 * @type Safe
 * @on Safe
 * @off Safe
 * @default Safe
 *
 * @arg ComboSafe
 * @text Text Safe
 * @desc Safe
 * @type Safe
 * @option Option Safe
 * @value Value Safe
 * @default Safe
 *
 * @help
 * Safe
 */

/*:ja
 * @plugindesc Safe
 * @help
 * Safe
 */

/*~struct~Safe:
 * @param Safe
 * @text Text Safe
 * @desc Safe
 * @type Safe
 * @dir Safe
 * @default Safe
 * @parent Safe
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
    })('Safe');

    // Parse plugin parameters
    const params = PluginManager.parameters(PLUGIN_NAME);

    const safe = params['Safe'] ?? 'Safe';

    // Register plugin commands

    PluginManager.registerCommand(PLUGIN_NAME, 'Safe', function(args) {
        const safe = (args['Safe'] ?? 'false') === 'true';
        const comboSafe = args['ComboSafe'] ?? 'Safe';

        // TODO: Implement command logic
        // Parsed args available as: safe, comboSafe
    });

    // Custom plugin code goes here

})();