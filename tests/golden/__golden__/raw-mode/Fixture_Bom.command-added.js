/*:
 * @target MZ
 * @plugindesc Fixture plugin saved with a byte order mark.
 * @author Example Author
 * @url https://example.invalid/Fixture_Bom
 *
 * @param Volume
 * @desc Volume of the sound effect.
 * @type number
 * @min 0
 * @max 100
 * @default 90
 *
 * @param Prefix
 * @desc Text written before each log line.
 * @type string
 * @default Bom
 *
 * @param Offset
 * @desc Pan and pitch offsets.
 * @type struct<Offset>
 * @default {"pan":"0","pitch":"100"}
 *
 * @command PlayCue
 * @text Play Cue
 * @desc Plays a named sound effect.
 *
 * @arg cue
 * @text Cue
 * @desc Name of the sound effect.
 * @type string
 * @default Cursor1
 *
 * @command AddedCommand
 * @text Added Command
 * @desc Added command
 *
 * @help
 * Fixture_Bom.js
 * 
 * Plays a sound effect with a prefix in the log.
 */

/*~struct~Offset:
 * @param pan
 * @text Pan
 * @type number
 * @min -100
 * @max 100
 * @default 0
 *
 * @param pitch
 * @text Pitch
 * @type number
 * @min 50
 * @max 150
 * @default 100
 */

(() => {
    'use strict';

    const params = PluginManager.parameters('Fixture_Bom');
    const volume = Number(params['Volume'] || 90);
    const prefix = String(params['Prefix'] || 'Bom');
    const offset = JSON.parse(params['Offset'] || '{}');

    PluginManager.registerCommand('Fixture_Bom', 'PlayCue', args => {
        const se = { name: args.cue, volume, pitch: Number(offset.pitch || 100), pan: Number(offset.pan || 0) };
        console.log(prefix + ': ' + se.name);
        AudioManager.playSe(se);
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
    })('Fixture_Bom');
    // --- New commands (added by MZ Plugin Studio) ---
    PluginManager.registerCommand(PLUGIN_NAME, 'AddedCommand', function(args) {

        // TODO: Implement command logic
    });
    // --- End new commands ---

})();
