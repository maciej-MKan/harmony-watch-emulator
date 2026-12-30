# Architecture

```
ui/ (browser or Electron) ──WebSocket── host/ (Node.js) ──stdin/stdout── hwemu-engine (C++)
```

- **`engine/`** builds the upstream engine without a window. `src/` holds the drivers (display, touch, crown, keys, timers) and the message loop; `shim/` replaces firmware headers; `patches/` holds the changes to upstream. One process runs one app, so a crash or memory exhaustion ends only that app.
- **`host/`** opens packages, compiles projects, implements the `@system.*` services and serves the GUI. `prelude.js` is the part that runs inside the watch engine, so it must stay ES5.
- **`third_party/`** is filled by `scripts/fetch-deps.sh` from the commits in `deps.lock` and is not committed.

## Protocol

Each frame is `u32 length (LE)`, `u8 type`, payload. Type 1 is JSON, type 2 is an image rectangle: `u16 x, y, w, h`, then BGRA pixels. The host answers every image with `ack`; the engine keeps at most two unacknowledged frames.

Host to engine: `launch`, `touch`, `crown`, `key`, `back`, `show`, `hide`, `ret`, `event`, `peerMessage`, `redraw`, `tree`, `heap`, `eval`, `quit`. Engine to host: `launched`, `call`, `log`, `peer`, `screenOn`, `reply`, `terminated`, `fatal`. Engine diagnostics go to stderr.

## Compiler

Pages are compiled the way the official `ace-loader` does it: HML becomes a `render` function of `_c`/`_i`/`_l` calls, CSS becomes a style object, and JavaScript is lowered to ES5 and bundled into one file. A `.lines` file next to each output maps lines back to the sources.
