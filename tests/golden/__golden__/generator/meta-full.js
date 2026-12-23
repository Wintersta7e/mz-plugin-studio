/*:
 * @target MZ
 * @plugindesc Every metadata field
 * @author Example Author
 * @version 2.1.0
 * @url https://example.invalid/meta-full
 * @base Fixture_Base
 * @orderAfter Fixture_Before
 * @orderBefore Fixture_After
 * @noteParam Portrait
 * @noteType file
 * @noteDir img/pictures/
 * @noteData actors
 * @requiredAssets img/pictures/Fixture_Asset
 *
 * @help
 * First help line.
 * Second help line.
 */

/*:ja
 * @plugindesc 説明
 * @help
 * ヘルプの一行目
 * ヘルプの二行目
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
    })('Fixture_MetaFull');

    // Custom plugin code goes here

})();