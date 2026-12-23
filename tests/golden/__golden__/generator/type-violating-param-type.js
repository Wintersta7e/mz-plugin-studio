// dropped: none
// skipped: 0 type
/*:
 * @target MZ
 * @plugindesc Holds imported parameters
 * @author Example Author
 * @version 1.0.0
 * @url https://example.invalid/params-host
 *
 * @param Label
 * @desc A string parameter.
 * @type string
 * @default Hello
 *
 */

/*~struct~Point:
 * @param x
 * @text X
 * @type number
 * @default 0
 *
 * @param y
 * @text Y
 * @type number
 * @default 0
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
    })('Fixture_ParamsHost');

    // Parse plugin parameters
    const params = PluginManager.parameters(PLUGIN_NAME);

    const label = params['Label'] ?? 'Hello';

    // Custom plugin code goes here

})();