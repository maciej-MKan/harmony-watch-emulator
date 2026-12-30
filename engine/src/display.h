// Ekran, dotyk, koronka i klawisze zegarka jako sterowniki graphic_ui.
#pragma once
#include <deque>
#include <string>
#include <vector>

#include "dock/key_input_device.h"
#include "dock/pointer_input_device.h"
#include "dock/rotate_input_device.h"
#include "engines/gfx/soft_engine.h"

namespace hwemu {
class Display final : public OHOS::SoftEngine {
public:
    static Display &Get();
    void Setup(uint16_t width, uint16_t height, bool round, const std::string &fontDir);
    OHOS::BufferInfo *GetFBBufferInfo() override;
    void Flush(const OHOS::Rect &rect) override;
    void Invalidate();
    // Wysyła zmieniony obszar, o ile host nadąża z odbiorem.
    void Present();
    void Ack() { inFlight_ = inFlight_ > 0 ? inFlight_ - 1 : 0; }
    bool Dirty() const { return dirty_; }

private:
    std::vector<uint8_t> fb_;
    OHOS::BufferInfo info_ {};
    bool dirty_ = false;
    int x1_ = 0, y1_ = 0, x2_ = 0, y2_ = 0;
    int inFlight_ = 0;
};

class Touch final : public OHOS::PointerInputDevice {
public:
    static Touch &Get();
    void Push(int x, int y, bool pressed) { events_.push_back({x, y, pressed}); }
    bool Read(OHOS::DeviceData &data) override;

private:
    struct Event { int x, y; bool pressed; };
    std::deque<Event> events_;
    Event last_ {0, 0, false};
};

class Crown final : public OHOS::RotateInputDevice {
public:
    static Crown &Get();
    void Push(int delta) { pending_ += delta; }
    bool Read(OHOS::DeviceData &data) override;

private:
    int pending_ = 0;
};

class Keys final : public OHOS::KeyInputDevice {
public:
    static Keys &Get();
    void Push(int code, bool pressed) { events_.push_back({code, pressed}); }
    bool Read(OHOS::DeviceData &data) override;

private:
    struct Event { int code; bool pressed; };
    std::deque<Event> events_;
};
} // namespace hwemu
