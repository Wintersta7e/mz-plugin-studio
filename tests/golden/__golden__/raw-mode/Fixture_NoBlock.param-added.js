// Fixture_NoBlock.js
// A plugin without an annotation block: the Plugin Manager shows no description or parameters.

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
    })('Fixture_NoBlock');
    const params = PluginManager.parameters(PLUGIN_NAME);
    // --- New parameters (added by MZ Plugin Studio) ---
    const addedParam = params['AddedParam'] ?? 'added';
    // --- End new parameters ---

    let flashes = 0;

    PluginManager.registerCommand('Fixture_NoBlock', 'Flash', () => {
        flashes++;
        $gameScreen.startFlash([255, 255, 255, 128], 8);
    });

    const _Game_System_onAfterLoad = Game_System.prototype.onAfterLoad;
    Game_System.prototype.onAfterLoad = function() {
        _Game_System_onAfterLoad.call(this);
        flashes = 0;
    };
})();
