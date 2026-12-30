// prompt.showToast i prompt.showDialog rysowane tym samym silnikiem co aplikacja.
#include <algorithm>
#include <memory>
#include <vector>

#include "app.h"
#include "cJSON.h"
#include "components/root_view.h"
#include "components/ui_label.h"
#include "components/ui_label_button.h"
#include "components/ui_view_group.h"
#include "gfx_utils/style.h"

namespace hwemu {
using namespace OHOS;
namespace {
constexpr const char *FONT = "HarmonyOS_Sans_Regular";
uint64_t g_toastUntil = 0;
UILabel *g_toast = nullptr;

struct ButtonListener : public UIView::OnClickListener {
    int index = 0;
    bool OnClick(UIView &, const ClickEvent &) override;
};

struct Dialog {
    int id;
    UIViewGroup *root;
    std::vector<UIView *> views;
    std::vector<std::unique_ptr<ButtonListener>> listeners;
    int result = -2; // -2: otwarty, -1: anulowany, >=0: indeks przycisku
};
std::unique_ptr<Dialog> g_dialog;

bool ButtonListener::OnClick(UIView &, const ClickEvent &)
{
    if (g_dialog && g_dialog->result == -2) {
        g_dialog->result = index;
    }
    return true;
}

struct CancelListener : public UIView::OnClickListener {
    bool OnClick(UIView &, const ClickEvent &) override
    {
        if (g_dialog && g_dialog->result == -2) {
            g_dialog->result = -1;
        }
        return true;
    }
} g_cancel;

UILabel *MakeLabel(const std::string &text, int width, int size)
{
    auto *label = new UILabel();
    label->SetLineBreakMode(UILabel::LINE_BREAK_WRAP);
    label->SetAlign(TEXT_ALIGNMENT_CENTER, TEXT_ALIGNMENT_CENTER);
    label->SetFont(FONT, static_cast<uint8_t>(size));
    label->SetStyle(STYLE_TEXT_COLOR, Color::White().full);
    label->SetWidth(static_cast<int16_t>(width));
    label->SetText(text.c_str());
    label->ReMeasure();
    return label;
}

void RemoveToast()
{
    if (g_toast != nullptr) {
        g_toast->Invalidate();
        RootView::GetInstance()->Remove(g_toast);
        delete g_toast;
        g_toast = nullptr;
    }
}

void RemoveDialog()
{
    if (!g_dialog) {
        return;
    }
    g_dialog->root->Invalidate();
    RootView::GetInstance()->Remove(g_dialog->root);
    g_dialog->root->RemoveAll();
    for (UIView *v : g_dialog->views) {
        delete v;
    }
    delete g_dialog->root;
    g_dialog.reset();
}

void KeepOnTop(UIView *view, UIView *above = nullptr)
{
    // Zmiana strony dokłada nowe drzewo na koniec, więc nakładka musi wrócić na wierzch.
    if (view != nullptr && view->GetNextSibling() != above) {
        RootView::GetInstance()->Remove(view);
        RootView::GetInstance()->Add(view);
        view->Invalidate();
    }
}
} // namespace

void ShowToast(const std::string &text, int durationMs)
{
    RemoveToast();
    const int w = Config().width, h = Config().height;
    g_toast = MakeLabel(text, w * 3 / 4, std::max(16, h / 17));
    g_toast->SetStyle(STYLE_BACKGROUND_COLOR, Color::GetColorFromRGB(0x33, 0x33, 0x33).full);
    g_toast->SetStyle(STYLE_BACKGROUND_OPA, OPA_OPAQUE);
    g_toast->SetStyle(STYLE_BORDER_RADIUS, 24);
    for (auto key : {STYLE_PADDING_TOP, STYLE_PADDING_BOTTOM}) {
        g_toast->SetStyle(key, 12);
    }
    g_toast->SetPosition(static_cast<int16_t>((w - g_toast->GetWidth()) / 2),
                         static_cast<int16_t>(h * 4 / 5 - g_toast->GetHeight()));
    g_toast->SetTouchable(false);
    RootView::GetInstance()->Add(g_toast);
    g_toast->Invalidate();
    g_toastUntil = NowMs() + static_cast<uint64_t>(std::clamp(durationMs, 1500, 10000));
}

void ShowDialog(const std::string &title, const std::string &message, const std::string &buttonsJson, int id)
{
    if (g_dialog) {
        DispatchToJs("ret", g_dialog->id, "{\"index\":-1}");
        RemoveDialog();
    }
    const int w = Config().width, h = Config().height;
    g_dialog = std::make_unique<Dialog>();
    g_dialog->id = id;
    auto *root = g_dialog->root = new UIViewGroup();
    root->SetPosition(0, 0, static_cast<int16_t>(w), static_cast<int16_t>(h));
    root->SetStyle(STYLE_BACKGROUND_COLOR, Color::Black().full);
    root->SetStyle(STYLE_BACKGROUND_OPA, 230);
    root->SetTouchable(true);
    root->SetOnClickListener(&g_cancel);

    const int textW = w * 3 / 4;
    int y = h / 7;
    auto addText = [&](const std::string &text, int size) {
        if (text.empty()) {
            return;
        }
        UILabel *label = MakeLabel(text, textW, size);
        label->SetPosition(static_cast<int16_t>((w - textW) / 2), static_cast<int16_t>(y));
        y += label->GetHeight() + 12;
        root->Add(label);
        g_dialog->views.push_back(label);
    };
    addText(title, std::max(18, h / 14));
    addText(message, std::max(16, h / 17));

    cJSON *buttons = cJSON_Parse(buttonsJson.c_str());
    const int count = std::max(1, std::min(3, cJSON_GetArraySize(buttons)));
    const int gap = 12, bh = h / 7, bw = (textW - gap * (count - 1)) / count;
    for (int i = 0; i < count; i++) {
        cJSON *item = cJSON_GetArrayItem(buttons, i);
        const char *text = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(item, "text"));
        auto *button = new UILabelButton();
        button->SetPosition(static_cast<int16_t>((w - textW) / 2 + i * (bw + gap)), static_cast<int16_t>(h * 5 / 7),
                            static_cast<int16_t>(bw), static_cast<int16_t>(bh));
        button->SetFont(FONT, static_cast<uint8_t>(std::max(16, h / 17)));
        button->SetText(text != nullptr ? text : "OK");
        auto listener = std::make_unique<ButtonListener>();
        listener->index = i;
        button->SetOnClickListener(listener.get());
        root->Add(button);
        g_dialog->listeners.push_back(std::move(listener));
        g_dialog->views.push_back(button);
    }
    cJSON_Delete(buttons);
    RootView::GetInstance()->Add(root);
    root->Invalidate();
}

void TickOverlay()
{
    if (g_toast != nullptr && NowMs() >= g_toastUntil) {
        RemoveToast();
    }
    if (g_dialog && g_dialog->result != -2) {
        const int id = g_dialog->id, result = g_dialog->result;
        RemoveDialog();
        DispatchToJs("ret", id, ("{\"index\":" + std::to_string(result) + "}").c_str());
    }
    KeepOnTop(g_toast);
    if (g_dialog) {
        KeepOnTop(g_dialog->root, g_toast); // toast leży nad dialogiem
    }
}

void ClearOverlay()
{
    RemoveToast();
    RemoveDialog();
}
} // namespace hwemu
