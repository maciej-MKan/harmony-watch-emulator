# Harmony Watch Emulator

Uruchamia aplikacje HarmonyOS typu **lite wearable** na Linuksie, bez zegarka i bez DevEco Studio. [English](../README.md)

![Aplikacja pokazowa w emulatorze](screenshot.png)

Aplikacje działają na otwartym silniku z tej samej rodziny, której używają zegarki lite: OpenHarmony ACE Lite, renderer `ui_lite` i JerryScript, skompilowane na Linuksa. Układ, tekst, animacje i ograniczenia JavaScriptu wynikają z tego kodu, a nie z naśladowania go w przeglądarce.

## Co potrafi

- Otwiera podpisane i niepodpisane paczki `.hap`, `.app` i `.bin` oraz projekty DevEco Studio prosto ze źródeł. SDK HarmonyOS nie jest potrzebne.
- Przeładowuje projekt po zapisaniu pliku i pokazuje błędy z nazwą pliku źródłowego i numerem wiersza.
- Symuluje dotyk, koronkę, przycisk wstecz, baterię, czujniki, lokalizację, sieć, wibracje, pamięć i pliki.
- Wymienia wiadomości z symulowaną aplikacją na telefonie (`FeatureAbility.sendMsg` / `subscribeMsg`).
- Pokazuje konsolę, żądania sieciowe, drzewo widoków, pamięć JavaScriptu i zapisane dane.
- Działa bez okna, więc nadaje się do testów i zrzutów ekranu w CI.

## Instalacja

Pobierz AppImage, `.deb` lub `.rpm` ze strony [Releases](https://github.com/maciej-MKan/harmony-watch-emulator/releases). Paczki są dla x86-64 i wymagają glibc 2.35 lub nowszego (Ubuntu 22.04, Debian 12, Fedora 36).

Budowanie ze źródeł (Node.js 22, CMake 3.20+, kompilator C++17, `git`, najlepiej Ninja):

```sh
npm ci && npm run engine && npm run build && npm link
hwemu examples/showcase
```

## Użycie

```sh
hwemu MojaAplikacja.hap                    # GUI w przeglądarce
hwemu run ./MojProjekt --device gt5-46     # bez okna, konsola aplikacji
hwemu run app.hap --screenshot ekran.png
hwemu run ./MojProjekt --script test.json5 # kod wyjścia 0, gdy test przejdzie
```

Pełny opis: [docs/usage.md](usage.md) (po angielsku).

## Ograniczenia

- **Aplikacje ArkTS nie działają.** Paczki z `module.json` i `.abc` (Watch 4, Watch 5, Watch Ultimate) wymagają innego środowiska.
- Oprogramowanie zegarków to zamknięta odmiana otwartego silnika. Wyniki mogą się różnić, więc przed wydaniem sprawdź aplikację na prawdziwym zegarku.
- Limit pamięci JavaScriptu prawdziwych zegarków nie jest publiczny. Domyślnie jest to 512 kB; niższy limit pomaga wcześnie wykryć problemy.
- Wyrażenia regularne nie działają, bo upstreamowa konfiguracja JerryScriptu nie zawiera `RegExp`. Kompilator o tym ostrzega.
- `@ohos.security.huks` obsługuje tylko klucze AES i HMAC. `video` i `camera` niczego nie wyświetlają, bo zegarki lite nie mają usług multimediów.
- Litery dewanagari i bengalskie nie są łączone. Pismo arabskie, hebrajskie i tajskie wyświetla się poprawnie, ale zegarek może używać innych czcionek.

Dokładność emulatora można poprawić, uruchamiając na swoim zegarku [aplikację pomiarową](../examples/probe).

To nieoficjalny projekt, niezwiązany z Huawei. Licencja: Apache 2.0.
