// Konfiguracja silnika ACE Lite dla emulatora.
// Odpowiada profilowi zegarka (targets/liteos_m) z tą różnicą, że moduły zależne od
// sprzętu dostarcza host, a nie sterowniki.
#ifndef OHOS_ACELITE_CONFIG_H
#define OHOS_ACELITE_CONFIG_H

#include "graphic_config.h"

#define TARGET_SIMULATOR 1
#define OHOS_ACELITE_PRODUCT_WATCH 1
#define SCREENSIZE_SPECIFIED 1
#define JS_ENGINE_EXTERNAL_CONTEXT 1
#define JSFWK_TEST 0
#define JS_PROFILER 0
#define ENABLE_MODULE_REQUIRE_TEST 0

#define FEATURE_PRODUCT_MODULE 1
#define FEATURE_FEATURE_ABILITY_MODULE 1
#define FEATURE_TIMER_MODULE 1
#define SYNC_TIMER_CALLBACK
#define FEATURE_LOCALIZATION_MODULE 1
#define FEATURE_INTL_MODULE 1
#define FEATURE_NUMBER_FORMAT 1
#define FEATURE_DATE_FORMAT 1
#define FEATURE_LAZY_LOADING_MODULE 1
#define FEATURE_API_VERSION 1
#define FEATURE_SCREEN_ON_VISIBLE 1
#define FEATURE_ROTATION_API 1
#define FEATURE_CUSTOM_ENTRY_PAGE 1

#define FEATURE_COMPONENT_CANVAS 1
#define FEATURE_COMPONENT_EDITTEXT 1
#define FEATURE_COMPONENT_QRCODE 1

#define CONSOLE_LOG_LINE_MAX_LENGTH (1024)
#define PROFILER_ENABLE_FLAG_FILE "/nonexistent/profiler_enable"

#endif
