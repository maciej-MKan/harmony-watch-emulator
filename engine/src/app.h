// Stan uruchomionej aplikacji i funkcje, z których korzystają moduły zastępcze.
#pragma once
#include <cstdint>
#include <string>

namespace hwemu {
struct AppConfig {
    int width = 466, height = 466;
    bool round = true;
    uint32_t heapKb = 0;
    std::string fontDir, language = "en", region = "US", deviceType = "liteWearable";
    std::string appPath, bundleName, page, dataRoot, prelude;
    int compatibleApi = 6, targetApi = 6;
    bool snapshot = false;
    bool columns = false; // miejsca błędów z numerem kolumny, dla kodu z mapami źródeł
};
AppConfig &Config();

uint64_t NowMs();
void RequestTerminate(const char *reason);
[[noreturn]] void Fatal(const char *code, const std::string &message);

// platform.cpp
int NextTimerDelay();
void RunTimers();
void RunAsyncWork();
void DeliverPeerMessage(const char *bundleName, const char *message);

// bridge.cpp
void InstallBridge();
void DispatchToJs(const char *kind, int id, const char *json);
std::string EvalJs(const char *code);
void ReportJsError(uint32_t errorValue, const char *where);

// overlay.cpp
void ShowToast(const std::string &text, int durationMs);
void ShowDialog(const std::string &title, const std::string &message, const std::string &buttonsJson, int id);
void TickOverlay();
void ClearOverlay();
} // namespace hwemu

struct cJSON;
namespace hwemu {
cJSON *DumpTree();
}
