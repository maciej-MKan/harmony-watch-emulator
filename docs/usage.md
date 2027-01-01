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

Fields for `--state` and the `state` step: `battery`, `charging`, `brightness` (1–255), `brightnessMode`, `network` (`none`, `bluetooth`, `wifi`, `4g`), `phone`, `heartRate`, `steps`, `onBody`, `compass`, `barometer`, `light`, `proximity`, `accelerometer {x,y,z}`, `gyroscope {x,y,z}`, `orientation {alpha,beta,gamma}`, `location {latitude,longitude,altitude,accuracy}`, `locationEnabled`, `bleDevices [{addr,addrType,rssi,txpower,data}]`, `fetchDelayMs`, `fetchGapMs`.

`fetchGapMs` makes requests that start too soon after the previous one fail with code -9. Some watches were seen doing this.

## Supported modules

`@system.app`, `battery`, `bluetooth`, `brightness`, `cipher`, `configuration`, `device`, `fetch`, `file`, `geolocation`, `mediaquery`, `network`, `notification`, `package`, `prompt`, `request`, `router`, `sensor`, `storage`, `vibrator`, and the global `FeatureAbility`.

From `@ohos.*`, the modules that the SDK marks as available on lite wearables: `net.http`, `net.webSocket` (client), `router`, `screenLock`, `security.cryptoFramework` (digests and random numbers) and `security.huks` (AES and HMAC keys). They take JavaScript memory only in apps that use them.

Limits and error codes of `storage` and `file` follow OpenHarmony: keys up to 32 bytes, values up to 128 bytes, `readText` up to 4 KB. `@system.fetch` fails with -6 when it cannot connect and with -1 for a wrong address, as a Watch Fit 3 does. After a failed request it calls only `fail`, not `complete`, so do not continue or retry from `complete` alone.

Fonts, line height, `device.getInfo` of the `fit3` profile, sensor rates and the limits above were compared with a Watch Fit 3 (firmware 5.0.0.37). An app can take about 48 KB more JavaScript memory on the watch than here, because the watch keeps the system modules outside that memory.

App data is kept in `~/.local/share/hwemu/apps/<bundle name>`; use `--data` to change it.

## Packages from DevEco Studio

Release builds put the whole page in one line, and their source maps are not in the package. Pass the map directory to see original files and lines in errors:

```sh
hwemu run app.hap --maps <directory with app.js.map and pages/…>
```

A watch runs the compiled `.bc` snapshots, while the emulator prefers `.js`, because it gives better error messages. Use `--snapshot` to run the snapshots.

## Recording

**Record** in the GUI saves a WebM video of the screen.

## Environment

`HWEMU_ENGINE_DIR` points to a directory with `hwemu-engine` and `fonts`.
