// hwemu-engine: ACE Lite w procesie bez okna, sterowany przez hosta protokołem z ipc.h.
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <execinfo.h>
#include <fstream>
#include <sstream>
#include <unistd.h>

#include "app.h"
#include "cJSON.h"
#include "common/task_manager.h"
#include "components/root_view.h"
#include "display.h"
#include "ipc.h"
#include "jerryscript-port-default.h"
#include "jerryscript.h"
#include "js_ability.h"
#include "js_async_work.h"
#include "js_debugger_config.h"
#include "product_adapter.h"

extern "C" int hwemu_track_columns; // jerryscript-0001

using namespace hwemu;
using namespace OHOS::ACELite;

namespace hwemu {
AppConfig &Config()
{
    static AppConfig config;
    return config;
}

namespace {
bool g_terminate = false;
std::string g_terminateReason;
std::string g_consoleLine;
constexpr const char *LEVELS[] = {"fatal", "error", "warn", "info", "debug", "trace", "log"};
}

void RequestTerminate(const char *reason)
{
    g_terminate = true;
    g_terminateReason = reason;
}

void Fatal(const char *code, const std::string &message)
{
    cJSON *m = cJSON_CreateObject();
    cJSON_AddStringToObject(m, "t", "fatal");
    cJSON_AddStringToObject(m, "code", code);
    cJSON_AddStringToObject(m, "message", message.c_str());
    Ipc::Get().Send(m);
    _exit(70);
}
} // namespace hwemu

namespace {
void OnCrash(int sig)
{
    void *frames[48];
    int n = backtrace(frames, 48);
    backtrace_symbols_fd(frames, n, STDERR_FILENO);
    signal(sig, SIG_DFL);
    raise(sig);
}

void OnConsole(uint8_t level, const char *content)
{
    // Silnik podaje tekst kawałkami z prefiksem poziomu; składamy z nich pełne wiersze.
    if (content == nullptr) {
        return;
    }
    for (const char *p = content; *p != '\0'; p++) {
        if (*p != '\n') {
            g_consoleLine += *p;
            continue;
        }
        size_t skip = 0;
        if (g_consoleLine.compare(0, 9, "[Console ") == 0) {
            size_t end = g_consoleLine.find("] ");
            skip = end == std::string::npos ? 0 : end + 2;
        }
        cJSON *m = cJSON_CreateObject();
        cJSON_AddStringToObject(m, "t", "log");
        cJSON_AddStringToObject(m, "level", level < std::size(LEVELS) ? LEVELS[level] : "log");
        cJSON_AddStringToObject(m, "text", g_consoleLine.c_str() + skip);
        Ipc::Get().Send(m);
        g_consoleLine.clear();
    }
}

void OnJerryFatal(int code)
{
    const char *name = code == ERR_OUT_OF_MEMORY ? "JS_HEAP_OOM" : code == ERR_REF_COUNT_LIMIT ? "JS_REF_LIMIT"
                     : code == ERR_DISABLED_BYTE_CODE ? "JS_DISABLED_BYTE_CODE" : "JS_ASSERTION";
    Fatal(name, code == ERR_OUT_OF_MEMORY ? "JavaScript heap limit exceeded" : "JerryScript engine failure");
}

std::string Str(cJSON *m, const char *key, const std::string &fallback = "")
{
    const char *s = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(m, key));
    return s != nullptr ? s : fallback;
}

int Int(cJSON *m, const char *key, int fallback = 0)
{
    cJSON *v = cJSON_GetObjectItemCaseSensitive(m, key);
    return cJSON_IsNumber(v) ? static_cast<int>(v->valuedouble) : fallback;
}

void LoadConfig(cJSON *m)
{
    AppConfig &c = Config();
    c.width = Int(m, "width", c.width);
    c.height = Int(m, "height", c.height);
    c.round = Str(m, "shape", "circle") == "circle";
    c.heapKb = static_cast<uint32_t>(Int(m, "heapKb", 0));
    c.fontDir = Str(m, "fontDir");
    c.language = Str(m, "language", c.language);
    c.region = Str(m, "region", c.region);
    c.deviceType = Str(m, "deviceType", c.deviceType);
    c.appPath = Str(m, "appPath");
    c.bundleName = Str(m, "bundleName");
    c.page = Str(m, "page");
    c.dataRoot = Str(m, "dataRoot");
    c.prelude = Str(m, "prelude");
    c.compatibleApi = Int(m, "compatibleApi", 6);
    c.targetApi = Int(m, "targetApi", 6);
    c.snapshot = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(m, "snapshot"));
    c.columns = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(m, "columns"));
}

class App {
public:
    void Launch()
    {
        AppConfig &c = Config();
        hwemu_track_columns = c.columns;
        Display::Get().Setup(static_cast<uint16_t>(c.width), static_cast<uint16_t>(c.height), c.round, c.fontDir);
        OHOS::RootView::GetInstance()->SetPosition(0, 0);
        OHOS::RootView::GetInstance()->SetWidth(static_cast<int16_t>(c.width));
        OHOS::RootView::GetInstance()->SetHeight(static_cast<int16_t>(c.height));

        ProductAdapter::InitConsoleNativeHandler(OnConsole);
        ProductAdapter::InitDeviceInfo(c.deviceType.c_str());
        ProductAdapter::SetScreenSize(static_cast<uint16_t>(c.width), static_cast<uint16_t>(c.height));
        ProductAdapter::SetDefaultFontStyle("HarmonyOS_Sans", 30);
        ProductAdapter::ConfigPrivateDataRootPath(c.dataRoot.c_str());
        ProductAdapter::RegIsPNGSupportedHandler([](const char *, const char *) { return true; });
        ProductAdapter::RegSetScreenOnVisibleHandler([](bool visible) {
            Ipc::Get().SendText("screenOn", "value", visible ? "on" : "auto");
            return true;
        });
        ProductAdapter::RegExtraPresetModulesHook({InstallBridge, nullptr});
        ProductAdapter::RegTEHandlers({[] { OHOS::TaskManager::GetInstance()->TaskHandler(); }, nullptr});
        ProductAdapter::InitNativeMemPoolHook([](NativeMemInfo *info) { *info = {0, 0}; });

        DebuggerConfig debugger;
        debugger.heapSize = (c.heapKb != 0 ? c.heapKb : 512) * 1024;
        Debugger::GetInstance().ConfigEngineDebugger(debugger);

        JsAsyncWork::SetAppQueueHandler(this);
        std::string page = c.page.empty() ? "" : "{\"uri\":\"" + c.page + "\"}";
        ability_.Launch(c.appPath.c_str(), c.bundleName.c_str(), 1, page.empty() ? nullptr : page.c_str());
        jerry_port_default_set_fatal_handler(OnJerryFatal);
        Show();
        launched_ = true;
        Ipc::Get().SendText("launched", "bundle", c.bundleName);
    }

    int Loop()
    {
        uint64_t nextFrame = 0;
        for (;;) {
            uint64_t now = NowMs();
            int wait = NextTimerDelay();
            if (shown_ || Display::Get().Dirty()) {
                wait = std::min(wait, nextFrame > now ? static_cast<int>(nextFrame - now) : 0);
            }
            if (!Ipc::Get().Poll(wait)) {
                Destroy();
                return 0;
            }
            while (cJSON *m = Ipc::Get().Next()) {
                bool quit = Handle(m);
                cJSON_Delete(m);
                if (quit) {
                    Destroy();
                    return 0;
                }
            }
            if (!launched_) {
                continue;
            }
            RunAsyncWork();
            RunTimers();
            jerry_release_value(jerry_run_all_enqueued_jobs());
            now = NowMs();
            if (now >= nextFrame) {
                nextFrame = now + FRAME_MS;
                TickOverlay();
                if (shown_) {
                    ability_.HandleRenderTick();
                }
                Display::Get().Present();
            }
            if (g_terminate) {
                Destroy();
                Ipc::Get().SendText("terminated", "reason", g_terminateReason);
                return 0;
            }
        }
    }

private:
    static constexpr uint64_t FRAME_MS = 16;

    void Show()
    {
        if (!shown_) {
            shown_ = true;
            ability_.Show();
            Display::Get().Invalidate();
        }
    }

    void Hide()
    {
        if (shown_) {
            shown_ = false;
            ability_.Hide();
        }
    }

    void Destroy()
    {
        if (!launched_) {
            return;
        }
        Hide();
        ClearOverlay();
        ability_.TransferToDestroy();
        launched_ = false;
    }

    // Zwraca true, gdy silnik ma się zakończyć.
    bool Handle(cJSON *m)
    {
        const std::string t = Str(m, "t");
        if (t == "launch") {
            LoadConfig(m);
            Launch();
        } else if (t == "ack") {
            Display::Get().Ack();
        } else if (t == "quit") {
            return true;
        } else if (!launched_) {
            return false;
        } else if (t == "touch") {
            Touch::Get().Push(Int(m, "x"), Int(m, "y"), cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(m, "down")));
        } else if (t == "crown") {
            Crown::Get().Push(Int(m, "delta"));
        } else if (t == "key") {
            Keys::Get().Push(Int(m, "code"), cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(m, "down")));
        } else if (t == "show") {
            Show();
        } else if (t == "hide") {
            Hide();
        } else if (t == "back") {
            ability_.BackPressed();
        } else if (t == "ret" || t == "event") {
            char *json = cJSON_PrintUnformatted(m);
            DispatchToJs(t.c_str(), Int(m, "id"), json);
            cJSON_free(json);
        } else if (t == "peerMessage") {
            DeliverPeerMessage(Str(m, "bundle").c_str(), Str(m, "message").c_str());
        } else if (t == "redraw") {
            Display::Get().Invalidate();
        } else if (t == "tree" || t == "heap" || t == "eval") {
            Reply(m, t);
        }
        return false;
    }

    void Reply(cJSON *m, const std::string &t)
    {
        cJSON *r = cJSON_CreateObject();
        cJSON_AddStringToObject(r, "t", "reply");
        cJSON_AddNumberToObject(r, "id", Int(m, "id"));
        if (t == "tree") {
            cJSON_AddItemToObject(r, "data", DumpTree());
        } else if (t == "eval") {
            cJSON_AddStringToObject(r, "data", EvalJs(Str(m, "code").c_str()).c_str());
        } else {
            jerry_heap_stats_t stats = {};
            jerry_gc(JERRY_GC_PRESSURE_LOW);
            cJSON *data = cJSON_AddObjectToObject(r, "data");
            if (jerry_get_memory_stats(&stats)) {
                cJSON_AddNumberToObject(data, "size", static_cast<double>(stats.size));
                cJSON_AddNumberToObject(data, "used", static_cast<double>(stats.allocated_bytes));
                cJSON_AddNumberToObject(data, "peak", static_cast<double>(stats.peak_allocated_bytes));
            }
        }
        Ipc::Get().Send(r);
    }

    JSAbility ability_;
    bool launched_ = false;
    bool shown_ = false;
};
} // namespace

int main()
{
    signal(SIGPIPE, SIG_IGN);
    for (int sig : {SIGSEGV, SIGABRT, SIGBUS, SIGFPE, SIGILL}) {
        signal(sig, OnCrash);
    }
    Ipc::Get().Init();
    static App app;
    int rc = app.Loop();
    fflush(stdout);
    // Destruktory statyczne upstreamu zakładają kolejność z firmware'u, więc je pomijamy.
    _exit(rc);
}
