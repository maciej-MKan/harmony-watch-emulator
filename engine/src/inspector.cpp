// Zrzut drzewa widoków: podstawa inspektora w GUI i selektorów w testach.
#include "hwemu_text.h"
#include "app.h"
#include "cJSON.h"
#include "components/root_view.h"
#include "components/ui_abstract_progress.h"
#include "components/ui_edit_text.h"
#include "components/ui_label.h"
#include "components/ui_label_button.h"

namespace hwemu {
using namespace OHOS;
namespace {
const char *TypeName(UIViewType type)
{
    switch (type) {
        case UI_ROOT_VIEW: return "root";
        case UI_VIEW_GROUP: return "group";
        case UI_LABEL: return "text";
        case UI_ARC_LABEL: return "arc-text";
        case UI_EDIT_TEXT: return "input";
        case UI_LABEL_BUTTON: return "button";
        case UI_CHECK_BOX: return "checkbox";
        case UI_TOGGLE_BUTTON: return "switch";
        case UI_RADIO_BUTTON: return "radio";
        case UI_IMAGE_VIEW: return "image";
        case UI_BOX_PROGRESS: return "progress";
        case UI_SLIDER: return "slider";
        case UI_CIRCLE_PROGRESS: return "circle-progress";
        case UI_SCROLL_VIEW: return "scroll";
        case UI_LIST: return "list";
        case UI_PICKER: return "picker";
        case UI_TIME_PICKER: return "time-picker";
        case UI_SWIPE_VIEW: return "swiper";
        case UI_CANVAS: return "canvas";
        case UI_CHART: return "chart";
        case UI_IMAGE_ANIMATOR_VIEW: return "image-animator";
        case UI_QRCODE: return "qrcode";
        default: return "view";
    }
}

cJSON *Dump(UIView *view)
{
    cJSON *node = cJSON_CreateObject();
    UIViewType type = view->GetViewType();
    cJSON_AddStringToObject(node, "type", TypeName(type));
    if (view->GetViewId() != nullptr) {
        cJSON_AddStringToObject(node, "id", view->GetViewId());
    }
    Rect r = view->GetRect();
    const int box[4] = {r.GetLeft(), r.GetTop(), r.GetWidth(), r.GetHeight()};
    cJSON_AddItemToObject(node, "rect", cJSON_CreateIntArray(box, 4));
    cJSON_AddBoolToObject(node, "visible", view->IsVisible());
    cJSON_AddBoolToObject(node, "touchable", view->IsTouchable());
    const char *text = nullptr;
    if (type == UI_LABEL) {
        text = static_cast<UILabel *>(view)->GetText();
    } else if (type == UI_LABEL_BUTTON) {
        text = static_cast<UILabelButton *>(view)->GetText();
    } else if (type == UI_EDIT_TEXT) {
        text = static_cast<UIEditText *>(view)->GetText();
    } else if (type == UI_SLIDER || type == UI_BOX_PROGRESS || type == UI_CIRCLE_PROGRESS) {
        cJSON_AddNumberToObject(node, "value", static_cast<UIAbstractProgress *>(view)->GetValue());
    }
    if (text != nullptr) {
        cJSON_AddStringToObject(node, "text", hwemu::UnshapeText(text).c_str());
    }
    if (view->IsViewGroup()) {
        cJSON *children = cJSON_AddArrayToObject(node, "children");
        for (UIView *c = static_cast<UIViewGroup *>(view)->GetChildrenHead(); c != nullptr; c = c->GetNextSibling()) {
            cJSON_AddItemToArray(children, Dump(c));
        }
    }
    return node;
}
} // namespace

cJSON *DumpTree() { return Dump(RootView::GetInstance()); }
} // namespace hwemu
