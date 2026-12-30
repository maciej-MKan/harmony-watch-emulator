#include "ipc.h"

#include <cerrno>
#include <cstdlib>
#include <cstring>
#include <poll.h>
#include <unistd.h>

#include "cJSON.h"

namespace hwemu {
namespace {
constexpr uint32_t MAX_MESSAGE = 64U << 20;

void WriteAll(int fd, const void *data, size_t len)
{
    auto p = static_cast<const uint8_t *>(data);
    while (len > 0) {
        ssize_t n = write(fd, p, len);
        if (n < 0 && errno == EINTR) {
            continue;
        }
        if (n <= 0) {
            _exit(0); // host zniknął
        }
        p += n;
        len -= static_cast<size_t>(n);
    }
}
} // namespace

Ipc &Ipc::Get()
{
    static Ipc instance;
    return instance;
}

void Ipc::Init()
{
    // Biblioteki upstreamu piszą przez printf, dlatego stdout przejmuje stderr,
    // a protokół dostaje prywatny deskryptor.
    out_ = dup(STDOUT_FILENO);
    dup2(STDERR_FILENO, STDOUT_FILENO);
    setvbuf(stdout, nullptr, _IOLBF, 0);
}

void Ipc::Write(uint8_t type, const void *a, size_t aLen, const void *b, size_t bLen)
{
    uint32_t len = static_cast<uint32_t>(aLen + bLen);
    uint8_t head[5] = {uint8_t(len), uint8_t(len >> 8), uint8_t(len >> 16), uint8_t(len >> 24), type};
    WriteAll(out_, head, sizeof(head));
    WriteAll(out_, a, aLen);
    if (bLen > 0) {
        WriteAll(out_, b, bLen);
    }
}

void Ipc::Send(cJSON *message)
{
    char *text = cJSON_PrintUnformatted(message);
    cJSON_Delete(message);
    if (text != nullptr) {
        Write(1, text, strlen(text));
        cJSON_free(text);
    }
}

void Ipc::SendText(const char *type, const char *key, const std::string &value)
{
    cJSON *m = cJSON_CreateObject();
    cJSON_AddStringToObject(m, "t", type);
    cJSON_AddStringToObject(m, key, value.c_str());
    Send(m);
}

void Ipc::SendFrame(const uint8_t *fb, int stride, int x, int y, int w, int h)
{
    uint16_t head[4] = {uint16_t(x), uint16_t(y), uint16_t(w), uint16_t(h)};
    std::vector<uint8_t> pixels(size_t(w) * h * 4);
    for (int row = 0; row < h; row++) {
        memcpy(&pixels[size_t(row) * w * 4], fb + size_t(y + row) * stride + size_t(x) * 4, size_t(w) * 4);
    }
    Write(2, head, sizeof(head), pixels.data(), pixels.size());
}

void Ipc::Parse()
{
    size_t pos = 0;
    while (in_.size() - pos >= 5) {
        const uint8_t *p = &in_[pos];
        uint32_t len = p[0] | p[1] << 8 | p[2] << 16 | uint32_t(p[3]) << 24;
        if (len > MAX_MESSAGE) {
            open_ = false;
            break;
        }
        if (in_.size() - pos - 5 < len) {
            break;
        }
        if (p[4] == 1) {
            cJSON *m = cJSON_ParseWithLength(reinterpret_cast<const char *>(p + 5), len);
            if (m != nullptr) {
                queue_.push_back(m);
            }
        }
        pos += 5 + len;
    }
    in_.erase(in_.begin(), in_.begin() + static_cast<long>(pos));
}

bool Ipc::Poll(int timeoutMs)
{
    if (!open_) {
        return false;
    }
    pollfd fd = {STDIN_FILENO, POLLIN, 0};
    int ready = poll(&fd, 1, queue_.empty() ? timeoutMs : 0);
    if (ready <= 0) {
        return true;
    }
    uint8_t buf[65536];
    ssize_t n = read(STDIN_FILENO, buf, sizeof(buf));
    if (n == 0 || (n < 0 && errno != EINTR && errno != EAGAIN)) {
        open_ = false;
        return !queue_.empty();
    }
    if (n > 0) {
        in_.insert(in_.end(), buf, buf + n);
        Parse();
    }
    return true;
}

cJSON *Ipc::Next()
{
    if (queue_.empty()) {
        return nullptr;
    }
    cJSON *m = queue_.front();
    queue_.pop_front();
    return m;
}

cJSON *Ipc::WaitReply(int id)
{
    std::deque<cJSON *> pending;
    pending.swap(queue_);
    cJSON *reply = nullptr;
    while (reply == nullptr) {
        while (cJSON *m = Next()) {
            const char *type = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(m, "t"));
            cJSON *mid = cJSON_GetObjectItemCaseSensitive(m, "id");
            if (reply == nullptr && type != nullptr && strcmp(type, "ret") == 0 && mid != nullptr &&
                mid->valueint == id) {
                reply = m;
            } else {
                pending.push_back(m);
            }
        }
        if (reply == nullptr && !Poll(-1)) {
            _exit(0);
        }
    }
    queue_.swap(pending);
    return reply;
}
} // namespace hwemu
