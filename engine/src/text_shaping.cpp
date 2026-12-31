#include "hwemu_text.h"

#include <cstring>

#include "unicode/ubidi.h"
#include "unicode/uchar.h"
#include "unicode/ushape.h"
#include "unicode/utf16.h"
#include "unicode/utf8.h"

// ushape.cpp potrzebuje z putil.cpp tylko tego.
extern "C" int32_t uprv_min(int32_t a, int32_t b) { return a < b ? a : b; }

namespace hwemu {
namespace {
std::u16string ToUtf16(const char *text, int32_t length)
{
    std::u16string out;
    for (int32_t i = 0; i < length;) {
        UChar32 c;
        U8_NEXT_OR_FFFD(text, i, length, c);
        if (U_IS_BMP(c)) {
            out.push_back(static_cast<char16_t>(c));
        } else {
            out.push_back(U16_LEAD(c));
            out.push_back(U16_TRAIL(c));
        }
    }
    return out;
}

std::string ToUtf8(const std::u16string &text)
{
    std::string out;
    for (size_t i = 0; i < text.size();) {
        UChar32 c;
        U16_NEXT(text.data(), i, text.size(), c);
        uint8_t buf[U8_MAX_LENGTH];
        int32_t n = 0;
        U8_APPEND_UNSAFE(buf, n, c);
        out.append(reinterpret_cast<char *>(buf), n);
    }
    return out;
}

// Pierwsze bajty UTF-8: hebrajski i arabski D6-DF, formy prezentacyjne EF.
bool MayBeRtl(const char *text, size_t length)
{
    for (size_t i = 0; i < length; i++) {
        auto b = static_cast<uint8_t>(text[i]);
        if ((b >= 0xD6 && b <= 0xDF) || b == 0xEF) {
            return true;
        }
    }
    return false;
}

std::string Convert(const char *text, uint32_t options)
{
    size_t length = strlen(text);
    if (!MayBeRtl(text, length)) {
        return text;
    }
    std::u16string in = ToUtf16(text, static_cast<int32_t>(length));
    std::u16string out(in.size() * 2 + 1, 0);
    UErrorCode error = U_ZERO_ERROR;
    int32_t n = u_shapeArabic(in.data(), static_cast<int32_t>(in.size()), out.data(), static_cast<int32_t>(out.size()),
                              options | U_SHAPE_LENGTH_GROW_SHRINK | U_SHAPE_TEXT_DIRECTION_LOGICAL, &error);
    if (U_FAILURE(error)) {
        return text;
    }
    out.resize(n);
    // ICU zamienia wokalizację na formy z własną szerokością, a mają one leżeć nad i pod literą.
    for (char16_t &c : out) {
        constexpr char16_t MARKS[] = u"\u064B\u064B\u064C\u064C\u064D\u064D\u064E\u064E\u064F\u064F\u0650\u0650\u0651\u0651\u0652\u0652";
        if (c >= 0xFE70 && c <= 0xFE7F) {
            c = MARKS[c - 0xFE70];
        }
    }
    return ToUtf8(out);
}
} // namespace

std::string ShapeText(const char *text) { return Convert(text, U_SHAPE_LETTERS_SHAPE); }
std::string UnshapeText(const char *text) { return Convert(text, U_SHAPE_LETTERS_UNSHAPE); }

std::vector<VisualLetter> VisualOrder(const char *text, uint32_t length)
{
    std::vector<VisualLetter> out;
    if (!MayBeRtl(text, length)) {
        return out;
    }
    std::vector<UChar32> letters;
    std::u16string units; // jedna jednostka na znak, żeby indeksy się zgadzały
    for (int32_t i = 0; i < static_cast<int32_t>(length);) {
        UChar32 c;
        U8_NEXT_OR_FFFD(text, i, static_cast<int32_t>(length), c);
        letters.push_back(c);
        units.push_back(U_IS_BMP(c) ? static_cast<char16_t>(c) : u'\uFFFC');
    }
    UErrorCode error = U_ZERO_ERROR;
    auto count = static_cast<int32_t>(units.size());
    UBiDi *bidi = ubidi_openSized(count, 0, &error);
    ubidi_setPara(bidi, units.data(), count, UBIDI_DEFAULT_LTR, nullptr, &error);
    if (U_SUCCESS(error) && ubidi_getDirection(bidi) != UBIDI_LTR) {
        int32_t runs = ubidi_countRuns(bidi, &error);
        for (int32_t r = 0; r < runs; r++) {
            int32_t start = 0, size = 0;
            if (ubidi_getVisualRun(bidi, r, &start, &size) == UBIDI_LTR) {
                for (int32_t i = start; i < start + size; i++) {
                    out.push_back({static_cast<uint32_t>(letters[i]), static_cast<uint16_t>(i)});
                }
                continue;
            }
            // Znaki łączone bez szerokości trafiają przed swoją literę i od jej lewej krawędzi liczą położenie.
            for (int32_t i = start + size - 1; i >= start; i--) {
                out.push_back({static_cast<uint32_t>(u_charMirror(letters[i])), static_cast<uint16_t>(i)});
            }
        }
    }
    ubidi_close(bidi);
    return out;
}
} // namespace hwemu
