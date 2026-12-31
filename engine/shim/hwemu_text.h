// Pismo od prawej do lewej i łączenie liter arabskich. OpenHarmony ma w tym miejscu tylko atrapę (ui_text_shaping.cpp).
#ifndef HWEMU_TEXT_H
#define HWEMU_TEXT_H

#include <cstdint>
#include <string>
#include <vector>

namespace hwemu {
struct VisualLetter {
    uint32_t letter;
    uint16_t index; // miejsce w kolejności logicznej
};
// Zamienia litery arabskie na formy połączone; długości wierszy liczą się potem z właściwych glifów.
std::string ShapeText(const char *text);
std::string UnshapeText(const char *text);
// Kolejność rysowania jednego wiersza. Pusta, gdy tekst biegnie zwyczajnie od lewej do prawej.
std::vector<VisualLetter> VisualOrder(const char *text, uint32_t length);
} // namespace hwemu
#endif
