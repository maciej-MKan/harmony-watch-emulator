# Probe: measurements from a real watch

The emulator guesses a few things that Huawei does not document. This app measures them. See [issue #12](https://github.com/maciej-MKan/harmony-watch-emulator/issues/12).

1. Open `examples/probe` in DevEco Studio, or copy its `js/MainAbility` folder and `reqPermissions` into your own lite wearable project.
2. Change `bundleName` in `config.json` to the one in your debug profile, sign the package and install it with DevEco Assistant.
3. Keep the phone connected to the watch and to the internet. Start the app and wait for **Done**. It takes about a minute, or a few minutes when the watch leaves calls unanswered.
4. Scroll through the list and photograph all of it.
5. Tap **Metrics** and photograph that screen straight on. Tap it to go back; the measurements run again.
6. Tap **Memory** last. The counter grows until the system closes the app. Open the app again and photograph the first line, `Heap reached`.

Send the photos together with the watch model and firmware version (Settings, About). The first lines come from `device.getInfo`; the app does not read serial numbers, health data or location, and it sends nothing except test requests to example.com, ntfy.sh and cloudflare.com.
