#include "display.h"

#include <numeric>
#include <algorithm>

#include "common/graphic_startup.h"
#include "common/image_decode_ability.h"
#include "common/input_device_manager.h"
#include "events/key_event.h"
#include "font/ui_font.h"
#include "font/ui_font_header.h"
#include "font/ui_multi_font_manager.h"
#include "ipc.h"

namespace hwemu {
using namespace OHOS;

namespace {
// Tyle klatek może czekać na potwierdzenie, zanim zaczniemy scalać zmiany.
constexpr int MAX_IN_FLIGHT = 2;
// Pierwsza czcionka jest domyślna. Watch Fit 3 pisze krojem Medium.
constexpr const char *FONTS[] = {"HarmonyOS_Sans_Medium.ttf", "HarmonyOS_Sans_Regular.ttf",
                                 "HarmonyOS_Sans_Bold.ttf", "SourceHanSansSC-Regular.otf",
                                 "HarmonyOS_Sans_Naskh_Arabic_UI_Regular.ttf", "NotoSansHebrew-Regular.ttf",
                                 "NotoSansThai-Regular.ttf"};
constexpr uint16_t MAIN_FONTS = 3; // pozostałe tylko uzupełniają brakujące znaki
uint8_t g_fontMem[MIN_FONT_PSRAM_LENGTH];
uint8_t g_icuMem[SHAPING_WORD_DICT_LENGTH];
} // namespace

Display &Display::Get()
{
    static auto *instance = new Display();
    return *instance;
}

void Display::Setup(uint16_t width, uint16_t height, bool round, const std::string &fontDir)
{
    screenWidth_ = width;
    screenHeight_ = height;
    screenShape_ = round ? CIRCLE : RECTANGLE;
    fb_.assign(size_t(width) * height * 4, 0);
    for (size_t i = 3; i < fb_.size(); i += 4) {
        fb_[i] = 0xFF;
    }
    info_.rect = {0, 0, int16_t(width - 1), int16_t(height - 1)};
    info_.mode = ARGB8888;
    info_.color = 0x44;
    info_.phyAddr = info_.virAddr = fb_.data();
    info_.stride = width * 4;
    info_.width = width;
    info_.height = height;
    BaseGfxEngine::InitGfxEngine(this);

    GraphicStartUp::Init();
    static std::string dir;
    dir = fontDir + "/";
    GraphicStartUp::InitFontEngine(reinterpret_cast<uintptr_t>(g_fontMem), MIN_FONT_PSRAM_LENGTH, dir.c_str(),
                                   FONTS[0]);
    for (size_t i = 1; i < std::size(FONTS); i++) {
        UIFont::GetInstance()->RegisterFontInfo(FONTS[i]);
    }
    uint16_t fallback[std::size(FONTS) - MAIN_FONTS];
    std::iota(std::begin(fallback), std::end(fallback), MAIN_FONTS);
    for (uint16_t id = 0; id < MAIN_FONTS; id++) {
        UIMultiFontManager::GetInstance()->SetSearchFontList(id, fallback, std::size(fallback));
    }
    GraphicStartUp::InitLineBreakEngine(reinterpret_cast<uintptr_t>(g_icuMem), SHAPING_WORD_DICT_LENGTH, dir.c_str(),
                                        DEFAULT_LINE_BREAK_RULE_FILENAME);
    ImageDecodeAbility::GetInstance().SetImageDecodeAbility(IMG_SUPPORT_BITMAP | IMG_SUPPORT_JPEG | IMG_SUPPORT_PNG);
    InputDeviceManager::GetInstance()->Add(&Touch::Get());
    InputDeviceManager::GetInstance()->Add(&Crown::Get());
    InputDeviceManager::GetInstance()->Add(&Keys::Get());
}

BufferInfo *Display::GetFBBufferInfo() { return &info_; }

void Display::Flush(const Rect &rect)
{
    int l = std::max<int>(rect.GetLeft(), 0), t = std::max<int>(rect.GetTop(), 0);
    int r = std::min<int>(rect.GetRight(), screenWidth_ - 1), b = std::min<int>(rect.GetBottom(), screenHeight_ - 1);
    if (l > r || t > b) {
        return;
    }
    if (dirty_) {
        x1_ = std::min(x1_, l); y1_ = std::min(y1_, t);
        x2_ = std::max(x2_, r); y2_ = std::max(y2_, b);
    } else {
        x1_ = l; y1_ = t; x2_ = r; y2_ = b;
        dirty_ = true;
    }
}

void Display::Invalidate() { Flush(info_.rect); }

void Display::Present()
{
    if (!dirty_ || inFlight_ >= MAX_IN_FLIGHT) {
        return;
    }
    dirty_ = false;
    inFlight_++;
    Ipc::Get().SendFrame(fb_.data(), int(info_.stride), x1_, y1_, x2_ - x1_ + 1, y2_ - y1_ + 1);
}

Touch &Touch::Get()
{
    static auto *instance = new Touch();
    return *instance;
}

bool Touch::Read(DeviceData &data)
{
    if (!events_.empty()) {
        last_ = events_.front();
        events_.pop_front();
        // Scal ruchy, ale nigdy nie zgub wciśnięcia ani puszczenia.
        while (events_.size() > 1 && events_[0].pressed == last_.pressed && events_[1].pressed == last_.pressed) {
            last_ = events_.front();
            events_.pop_front();
        }
    }
    data.point = {int16_t(last_.x), int16_t(last_.y)};
    data.state = last_.pressed ? STATE_PRESS : STATE_RELEASE;
    return false; // jedno zdarzenie na odczyt, żeby stuknięcie miało osobne wciśnięcie i puszczenie
}

Crown &Crown::Get()
{
    static auto *instance = new Crown();
    return *instance;
}

bool Crown::Read(DeviceData &data)
{
    data.rotate = int16_t(std::clamp(pending_, -300, 300));
    pending_ = 0;
    return false;
}

Keys &Keys::Get()
{
    static auto *instance = new Keys();
    return *instance;
}

bool Keys::Read(DeviceData &data)
{
    if (events_.empty()) {
        data.state = INVALID_KEY_STATE;
        return false;
    }
    data.keyId = uint16_t(events_.front().code);
    data.state = events_.front().pressed ? STATE_PRESS : STATE_RELEASE;
    events_.pop_front();
    return !events_.empty();
}
} // namespace hwemu
