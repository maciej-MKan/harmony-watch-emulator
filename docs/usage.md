# Using hwemu

Run `hwemu --help` for the list of options.

## Test scripts

`hwemu run <app> --script file.json5` runs the steps in order and stops at the first failure. Exit codes: 0 passed, 1 a step failed, 2 the app crashed or could not start.

| Step | Example | Meaning |
| --- | --- | --- |
| `tap`, `longPress` | `"Start"`, `"#id"`, `[200, 300]` | Touch a view by exact text or id, or a point |
| `swipe` | `"left"`, `[350, 200, 50, 200, 150]` | Direction, or x1, y1, x2, y2 and optional time in ms |
| `crown` | `-30` | Turn the crown. Negative values scroll down; below 10 the engine ignores the turn |
| `key` | `"up"` | Press a key: `up`, `down`, `power` or a number |
| `back`, `hide`, `show` | `true` | Back key, send the app to the background, bring it back |
| `state` | `{ battery: 10 }` | Change the watch state, see below |
| `phone` | `"text"` or an object | Message from the phone. An object is sent as JSON |
| `wait` | `500`, `"Done"` | Wait for a time in ms, or up to 5 s for a view |
| `expect`, `expectNot` | `"Done"` | Require that a view is or is not visible |
| `expectExit` | `true` | Require that the app closed itself |
| `settle` | `true` | Wait until the screen stops changing |
| `screenshot` | `"out.png"` | Save the screen, relative to the script |

A view counts as visible only when some part of it is not clipped by its parents.

## Watch state

Fields for `--state` and the `state` step: `battery`, `charging`, `brightness` (1–255), `brightnessMode`, `network` (`none`, `bluetooth`, `wifi`, `4g`), `phone`, `heartRate`, `steps`, `onBody`, `compass`, `barometer`, `light`, `proximity`, `accelerometer {x,y,z}`, `gyroscope {x,y,z}`, `orientation {alpha,beta,gamma}`, `location {latitude,longitude,altitude,accuracy}`, `locationEnabled`, `fetchDelayMs`, `fetchGapMs`.

`fetchGapMs` makes requests that start too soon after the previous one fail with code -9. Some watches were seen doing this.

## Supported modules

`@system.app`, `battery`, `brightness`, `configuration`, `device`, `fetch`, `file`, `geolocation`, `network`, `notification`, `package`, `prompt`, `request`, `router`, `sensor`, `storage`, `vibrator`, and the global `FeatureAbility`.

Limits and error codes of `storage` and `file` follow OpenHarmony: keys up to 32 bytes, values up to 128 bytes, `readText` up to 4 KB. Network failure codes other than -9 are the emulator's own.

App data is kept in `~/.local/share/hwemu/apps/<bundle name>`; use `--data` to change it.

## Environment

`HWEMU_ENGINE_DIR` points to a directory with `hwemu-engine` and `fonts`.
