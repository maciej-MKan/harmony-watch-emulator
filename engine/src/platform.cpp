// Usługi systemowe, których ACE Lite oczekuje od LiteOS, sprowadzone do jednego wątku.
#include <chrono>
#include <cstdarg>
#include <cstring>
#include <deque>
#include <list>
#include <string>

#include "ability_kit.h"
#include "app.h"
#include "bundle_manager.h"
#include "cJSON.h"
#include "global.h"
#include "ipc.h"
#include "js_async_work.h"
#include "message_queue_utils.h"
#include "nativeapi_timer_task.h"
#include "platform_adapter.h"

using namespace hwemu;

namespace hwemu {
uint64_t NowMs()
{
    using namespace std::chrono;
    return static_cast<uint64_t>(duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count());
}
} // namespace hwemu

// --- zegary JS -----------------------------------------------------------------------------
namespace {
struct Timer {
    uint64_t due;
    unsigned period;
    bool repeat;
    void (*callback)(void *);
    void *context;
    uintptr_t id;
};
std::list<Timer> g_timers;
uintptr_t g_nextTimer = 1;
} // namespace

extern "C" int InitTimerTask(void) { return 0; }

extern "C" int StartTimerTask(bool isPeriodic, const unsigned int delay, void *userCallback, void *userContext,
                              timerHandle_t *timerHandle)
{
    Timer t {NowMs() + delay, delay > 0 ? delay : 1, isPeriodic, reinterpret_cast<void (*)(void *)>(userCallback),
             userContext, g_nextTimer++};
    g_timers.push_back(t);
    *timerHandle = reinterpret_cast<timerHandle_t>(t.id);
    return 0;
}

extern "C" int StopTimerTask(const timerHandle_t timerHandle)
{
    auto id = reinterpret_cast<uintptr_t>(timerHandle);
    g_timers.remove_if([id](const Timer &t) { return t.id == id; });
    return 0;
}

namespace hwemu {
int NextTimerDelay()
{
    uint64_t now = NowMs(), best = now + 1000;
    for (const Timer &t : g_timers) {
        best = t.due < best ? t.due : best;
    }
    return best <= now ? 0 : static_cast<int>(best - now);
}

void RunTimers()
{
    // Wywołanie może dodać lub skasować dowolny zegar, więc po każdym szukamy od nowa.
    // Zegary utworzone w trakcie obsługi czekają na następny obieg pętli.
    const uint64_t now = NowMs();
    const uintptr_t limit = g_nextTimer;
    for (;;) {
        auto best = g_timers.end();
        for (auto it = g_timers.begin(); it != g_timers.end(); ++it) {
            if (it->due <= now && it->id < limit && (best == g_timers.end() || it->due < best->due)) {
                best = it;
            }
        }
        if (best == g_timers.end()) {
            return;
        }
        Timer t = *best;
        if (t.repeat) {
            best->due = now + t.period;
        } else {
            g_timers.erase(best);
        }
        t.callback(t.context);
    }
}
} // namespace hwemu

// --- kolejka zadań asynchronicznych ------------------------------------------------------------
namespace {
std::deque<OHOS::ACELite::AbilityInnerMsg> g_queue;
}

namespace OHOS {
namespace ACELite {
QueueHandler MessageQueueUtils::CreateMessageQueue(uint32_t, uint32_t) { return &g_queue; }
int8_t MessageQueueUtils::DeleteMessageQueue(QueueHandler) { return MSGQ_OK; }
int8_t MessageQueueUtils::PutMessage(QueueHandler handler, const void *msgPtr, uint32_t)
{
    if (handler == nullptr || msgPtr == nullptr) {
        return MSGQ_FAIL;
    }
    g_queue.push_back(*static_cast<const AbilityInnerMsg *>(msgPtr));
    return MSGQ_OK;
}
int8_t MessageQueueUtils::GetMessage(QueueHandler, void *, uint32_t) { return MSGQ_FAIL; }

void PrintVersionTrace() {}
void SetEngineSnapshotMode(bool &mode) { mode = false; }
void SetEngineSnapshotModeManually(bool &mode) { mode = Config().snapshot; }
void Terminate(uint16_t) { RequestTerminate("app"); }
void Srand(unsigned seed) { srand(seed); }
} // namespace ACELite
} // namespace OHOS

namespace hwemu {
void RunAsyncWork()
{
    for (size_t n = g_queue.size(); n > 0; n--) {
        auto msg = g_queue.front();
        g_queue.pop_front();
        if (msg.msgId == OHOS::ACELite::ASYNCWORK) {
            auto *work = static_cast<OHOS::ACELite::AsyncWork *>(msg.data);
            OHOS::ACELite::JsAsyncWork::ExecuteAsyncWork(work);
        }
    }
}
} // namespace hwemu

// --- język i dane pakietu --------------------------------------------------------------------
extern "C" void GLOBAL_ConfigLanguage(const char *) {}

static int32_t CopyOut(const std::string &value, char *out, uint8_t len)
{
    if (out == nullptr || len == 0) {
        return -1;
    }
    snprintf(out, len, "%s", value.c_str());
    return 0;
}

extern "C" int32_t GLOBAL_GetLanguage(char *language, uint8_t len) { return CopyOut(Config().language, language, len); }
extern "C" int32_t GLOBAL_GetRegion(char *region, uint8_t len) { return CopyOut(Config().region, region, len); }

uint8_t GetBundleInfo(const char *, int32_t, BundleInfo *info)
{
    info->compatibleApi = Config().compatibleApi;
    info->targetApi = Config().targetApi;
    return 0;
}

// --- FeatureAbility: wiadomości do i od aplikacji na telefonie -----------------------------------
namespace {
SuccessCallback g_onPeerMessage = nullptr;

int32_t CallPeer(const char *op, const char *target, const std::string &body, uint32_t success, uint32_t fail,
                 uint32_t context);
} // namespace

namespace OHOS {
int32_t AbilityKit::RegisterReceiver(const char *, SuccessCallback success, FailCallback, uint32_t, uint32_t, uint32_t)
{
    g_onPeerMessage = success;
    Ipc::Get().SendText("peer", "op", "subscribe");
    return 0;
}
int32_t AbilityKit::UnregisterReceiver(const char *)
{
    g_onPeerMessage = nullptr;
    Ipc::Get().SendText("peer", "op", "unsubscribe");
    return 0;
}
int32_t AbilityKit::SendMsgToPeerApp(bool, const char *, const char *target, const uint8_t *body, uint32_t length,
                                     uint32_t success, uint32_t fail, uint32_t context)
{
    return CallPeer("send", target, std::string(reinterpret_cast<const char *>(body), length), success, fail, context);
}
int32_t AbilityKit::DetectPhoneApp(const char *, const char *target, uint32_t success, uint32_t fail, uint32_t context)
{
    return CallPeer("detect", target, "", success, fail, context);
}
int32_t AbilityKit::DetectResourceRelease() { return 0; }
int32_t AbilityKit::SendMsgResourceRelease() { return 0; }
} // namespace OHOS

#include "jerryscript.h"

namespace {
int32_t CallPeer(const char *op, const char *target, const std::string &body, uint32_t success, uint32_t fail,
                 uint32_t context)
{
    static int nextId = -1; // ujemne, żeby nie kolidować z identyfikatorami wywołań z JS
    int id = nextId--;
    cJSON *m = cJSON_CreateObject();
    cJSON_AddStringToObject(m, "t", "peer");
    cJSON_AddStringToObject(m, "op", op);
    cJSON_AddNumberToObject(m, "id", id);
    cJSON_AddStringToObject(m, "target", target);
    cJSON_AddStringToObject(m, "body", body.c_str());
    Ipc::Get().Send(m);
    cJSON *reply = Ipc::Get().WaitReply(id);
    bool ok = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(reply, "ok"));
    cJSON *codeItem = cJSON_GetObjectItemCaseSensitive(reply, "code");
    int code = codeItem != nullptr ? codeItem->valueint : 0;
    const char *text = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(reply, "data"));

    struct Result {
        jerry_value_t fn, ctx;
        std::string text;
        int code;
        bool ok;
    };
    auto *r = new Result {jerry_acquire_value(ok ? success : fail), jerry_acquire_value(context),
                          text != nullptr ? text : "", code, ok};
    cJSON_Delete(reply);
    bool queued = OHOS::ACELite::JsAsyncWork::DispatchAsyncWork([](void *data) {
        auto *res = static_cast<Result *>(data);
        if (jerry_value_is_function(res->fn)) {
            jerry_value_t args[2] = {
                jerry_create_string_from_utf8(reinterpret_cast<const jerry_char_t *>(res->text.c_str())),
                jerry_create_number(res->code)};
            jerry_value_t ret = jerry_call_function(res->fn, res->ctx, args, 2);
            ReportJsError(ret, "FeatureAbility");
            jerry_release_value(ret);
            jerry_release_value(args[0]);
            jerry_release_value(args[1]);
        }
        jerry_release_value(res->fn);
        jerry_release_value(res->ctx);
        delete res;
    }, r);
    return queued ? 0 : -1;
}
} // namespace

namespace hwemu {
void DeliverPeerMessage(const char *bundleName, const char *message)
{
    if (g_onPeerMessage == nullptr) {
        return;
    }
    char ability[] = "";
    char device[] = "phone";
    OHOS::FeatureAbilityDataInfo info;
    info.bundleName = const_cast<char *>(bundleName);
    info.message = const_cast<char *>(message);
    info.messageLength = static_cast<uint32_t>(strlen(message));
    info.abilityName = ability;
    info.deviceID = device;
    g_onPeerMessage(&info);
}
} // namespace hwemu
