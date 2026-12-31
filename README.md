# Harmony Watch Emulator

[![CI](https://github.com/maciej-MKan/harmony-watch-emulator/actions/workflows/ci.yml/badge.svg)](https://github.com/maciej-MKan/harmony-watch-emulator/actions/workflows/ci.yml)

Run HarmonyOS **lite wearable** apps on Linux, without a watch and without DevEco Studio. [Po polsku](docs/README.pl.md)

![The showcase app running in the emulator](docs/screenshot.png)

Apps run on the open-source engine family that lite watches use: OpenHarmony ACE Lite, the `ui_lite` renderer and JerryScript, compiled for Linux. Layout, text, animations and JavaScript limits come from that code, not from a browser imitating it.

## What it does

- Opens signed and unsigned `.hap`, `.app` and `.bin` packages, and DevEco Studio projects directly from source. The HarmonyOS SDK is not needed.
- Reloads a project when you save a file, and reports errors with the source file and line.
- Simulates touch, crown, back key, battery, sensors, location, network, vibration, storage and files.
- Exchanges messages with a simulated phone app (`FeatureAbility.sendMsg` / `subscribeMsg`).
- Shows the console, network requests, view tree, JavaScript memory and saved data.
- Runs without a window for automated tests and screenshots in CI.

Profiles: Watch Fit 2/3/4/4 Pro, Watch D, Watch GT 2/3/4/5, or any size such as `390x390-round`.

## Install

Download the AppImage, `.deb` or `.rpm` from [Releases](https://github.com/maciej-MKan/harmony-watch-emulator/releases). Packages are x86-64 and need glibc 2.35 or newer (Ubuntu 22.04, Debian 12, Fedora 36).

```sh
chmod +x harmony-watch-emulator-*.AppImage
./harmony-watch-emulator-*.AppImage MyWatchApp.hap
```

### From source

You need Node.js 22, CMake 3.20+, a C++17 compiler, `git` and preferably Ninja.

```sh
git clone https://github.com/maciej-MKan/harmony-watch-emulator
cd harmony-watch-emulator
npm ci
npm run engine      # downloads pinned sources and builds the engine
npm run build
npm link            # provides the hwemu command
hwemu examples/showcase
```

## Command line

```sh
hwemu MyWatchApp.hap                         # GUI in the browser
hwemu run ./MyProject --device gt5-46        # no window, console output
hwemu run app.hap --screenshot screen.png
hwemu run ./MyProject --script test.json5    # exit code 0 when it passes
hwemu info app.hap
```

A test script is a list of steps. Text selects a visible view:

```json5
[
  { tap: "Start" },
  { state: { network: "none" } },
  { expect: "No connection" },
  { screenshot: "offline.png" },
]
```

All steps and options are described in [docs/usage.md](docs/usage.md).

## Limits

- **ArkTS apps do not run.** Packages with `module.json` and `.abc` (Watch 4, Watch 5, Watch Ultimate) use a different runtime.
- Huawei's firmware is a closed fork of the open-source engine. Results can differ, so test on a real watch before release.
- The JavaScript memory limit of real watches is not public. The default is 512 kB; you can lower it to find memory problems early.
- Regular expressions fail because the upstream JerryScript configuration leaves `RegExp` out. The compiler warns about them.
- `@ohos.security.huks` supports only AES and HMAC keys. `video` and `camera` display nothing, because lite wearables have no media services.
- Devanagari and Bengali letters are not joined. Arabic, Hebrew and Thai text is displayed correctly, but the watch may use other fonts.

You can help to make the emulator more accurate by running the [probe app](examples/probe) on your watch.

## Security

An app's own code runs in a separate process, and its files stay in its own directory. This is not a sandbox: open only packages you trust. The GUI server listens on 127.0.0.1 and requires a random token.

## License

[Apache License 2.0](LICENSE). Third-party components and fonts are listed in [NOTICE](NOTICE). This is an unofficial project, not affiliated with Huawei. HarmonyOS is a trademark of its owner.
