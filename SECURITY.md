# Security

## Reporting a vulnerability

Please report security problems privately through GitHub's private vulnerability reporting
(the Security tab, "Report a vulnerability"), not in a public issue.

## Supported versions

Only the latest release receives fixes. Fixes ship in the next release; older releases are not patched.

## Scope

MZ Plugin Studio itself, and the plugin code it generates.

Text typed into a plugin's fields or a code template's options, imported from a `.mzparams` file, restored from saved data or applied from a preset cannot close the comment or string it is written into and run as code — in the generated plugin, in the code a template inserts, or in the descriptions of the `.d.ts` export. A template option written directly into code must fit there: while any option fails its template's check, the template dialog shows the problem and inserts or copies nothing. A way around either is a vulnerability, except in the two options that hold JavaScript by design (see below).

The MCP server is in scope too. It is off until the user turns it on. While it is on, it listens only on this computer (`127.0.0.1`) and refuses every request that lacks its access key or comes from a web page. A program that has the key can read the open project's location, its plugins and the names in its game data, and it can read, change and save the open plugins. It can save only into the `js/plugins` folder of the project that is open in the app, and only to a file that does not exist yet or is still as the app last read or saved it. A way around any of this is a vulnerability, apart from the limits below.

Known limits, not treated as vulnerabilities:

- Two template options are JavaScript by design and run as written: the Damage Modifier template's **Value** when
  **Modification Type** is "Custom formula", and the Custom Text Code template's **Replacement Expression**. Their
  check rejects line breaks, `;` and comments; it does not make the code safe. Insert only code you trust.

- Text in a field can still begin a line that RPG Maker MZ reads as an annotation tag (for example `@param`).
  The app warns about it. It can change how MZ presents or configures the plugin; it cannot make the text
  run as code.
- The app accepts Chromium's `--remote-debugging-port` switch. A program that can start the app with that
  switch already runs as you and can change your files directly.
- One native module ships outside the app archive, hash-pinned and loaded only for the one-time carry-over
  of saved state from an earlier version.
- A program that has the MCP server's access key can save code that your game then runs. Give the key only to a
  program you trust, and turn the server off when you do not need it.
- The access key is not encrypted. It is in `mcp-server.json` in the app's data folder, where programs that run
  as you can read it. Such programs can already change your files directly.
- The access key can leave your computer. **Copy Connection** puts it on the clipboard, and a clipboard history
  or sync may keep it or send it to your other devices. If someone took control of the app's window, they could
  also send a copied key out through your browser. The server still takes requests only from this computer.
- While the server is not running, another program on this computer can take its port. A program that connects to
  the address directly then sends the access key to that other program. The relay does not: before each
  message it checks that the port belongs to the app's own process, by its number and the time it was created, and
  it sends nothing when it cannot tell. Only a program that takes the port in the instant between that check and
  the message could still get the key. The app cannot see what happened to the port while it was closed, so it
  keeps the key when it finds the port free again. If you think another program got the key, make a new one with
  **New Key**.
- A save through the MCP server makes no known conflicting overwrite. A change that another program makes to the
  file between the app's check and its write is not detected, and is lost. The same is true of a save you make
  in the app.
- A save writes through a link. If a file in `js/plugins` is a link to a file somewhere else, a save through the
  MCP server changes that other file, as a save in the app does. A program with the key cannot make such a link,
  so look for links in a project you downloaded.
- The app and the relay are not signed, so Windows may warn about them. The README shows how to check a download.
