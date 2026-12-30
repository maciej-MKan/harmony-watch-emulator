// Protokół host <-> silnik: ramki [u32 LE długość][u8 typ][dane] na stdin/stdout.
//   typ 1: JSON, typ 2: fragment obrazu {u16 x, y, w, h} + piksele BGRA.
#pragma once
#include <cstdint>
#include <deque>
#include <functional>
#include <string>
#include <vector>

struct cJSON;

namespace hwemu {
class Ipc {
public:
    static Ipc &Get();
    void Init();
    // Czeka najwyżej timeoutMs i wczytuje komunikaty; false oznacza, że host się rozłączył.
    bool Poll(int timeoutMs);
    // Następny komunikat JSON lub nullptr; wywołujący zwalnia go przez cJSON_Delete.
    cJSON *Next();
    void Send(cJSON *message); // przejmuje własność
    void SendText(const char *type, const char *key, const std::string &value);
    void SendFrame(const uint8_t *fb, int stride, int x, int y, int w, int h);
    // Blokuje do odpowiedzi {"t":"ret","id":id}; pozostałe komunikaty trafiają do kolejki.
    cJSON *WaitReply(int id);

private:
    void Write(uint8_t type, const void *a, size_t aLen, const void *b = nullptr, size_t bLen = 0);
    void Parse();
    int out_ = -1;
    bool open_ = true;
    std::vector<uint8_t> in_;
    std::deque<cJSON *> queue_;
};
} // namespace hwemu
