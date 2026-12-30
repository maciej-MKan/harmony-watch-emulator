// Most JS <-> host. Moduły @system.* i @ohos.* są opisane w preludium JS hosta; tutaj są tylko prymitywy.
#include <cstring>
#include <string>
#include <vector>

#include "app.h"
#include "cJSON.h"
#include "ipc.h"
#include "jerryscript.h"

namespace hwemu {
namespace {
std::string ToString(jerry_value_t value)
{
    jerry_value_t str = jerry_value_to_string(value);
    if (jerry_value_is_error(str)) {
        jerry_release_value(str);
        return "";
    }
    std::vector<jerry_char_t> buf(jerry_get_utf8_string_size(str) + 1);
    size_t n = jerry_string_to_utf8_char_buffer(str, buf.data(), static_cast<jerry_size_t>(buf.size()));
    jerry_release_value(str);
    return std::string(reinterpret_cast<char *>(buf.data()), n);
}

jerry_value_t FromString(const char *s)
{
    return jerry_create_string_from_utf8(reinterpret_cast<const jerry_char_t *>(s));
}

std::string Arg(const jerry_value_t *args, jerry_length_t n, jerry_length_t i)
{
    return i < n && !jerry_value_is_undefined(args[i]) ? ToString(args[i]) : "";
}

int IntArg(const jerry_value_t *args, jerry_length_t n, jerry_length_t i)
{
    return i < n && jerry_value_is_number(args[i]) ? static_cast<int>(jerry_get_number_value(args[i])) : 0;
}

void SendCall(int id, const std::string &name, const std::string &argsJson, bool sync)
{
    cJSON *m = cJSON_CreateObject();
    cJSON_AddStringToObject(m, "t", "call");
    cJSON_AddNumberToObject(m, "id", id);
    cJSON_AddBoolToObject(m, "sync", sync);
    cJSON_AddStringToObject(m, "name", name.c_str());
    cJSON *args = cJSON_Parse(argsJson.c_str());
    cJSON_AddItemToObject(m, "args", args != nullptr ? args : cJSON_CreateNull());
    Ipc::Get().Send(m);
}

#define HANDLER(name) \
    jerry_value_t name(const jerry_value_t, const jerry_value_t, const jerry_value_t *args, const jerry_length_t n)

// call(id, nazwa, argumentyJson): odpowiedź przyjdzie przez __hwemuDispatch
HANDLER(Call)
{
    SendCall(IntArg(args, n, 0), Arg(args, n, 1), Arg(args, n, 2), false);
    return jerry_create_undefined();
}

// callSync(id, nazwa, argumentyJson) -> odpowiedź jako JSON
HANDLER(CallSync)
{
    int id = IntArg(args, n, 0);
    SendCall(id, Arg(args, n, 1), Arg(args, n, 2), true);
    cJSON *reply = Ipc::Get().WaitReply(id);
    char *text = cJSON_PrintUnformatted(reply);
    jerry_value_t result = FromString(text);
    cJSON_free(text);
    cJSON_Delete(reply);
    return result;
}

HANDLER(Toast)
{
    ShowToast(Arg(args, n, 0), IntArg(args, n, 1));
    return jerry_create_undefined();
}

HANDLER(Dialog)
{
    ShowDialog(Arg(args, n, 1), Arg(args, n, 2), Arg(args, n, 3), IntArg(args, n, 0));
    return jerry_create_undefined();
}

void AddFunction(jerry_value_t target, const char *name, jerry_external_handler_t handler)
{
    jerry_value_t key = FromString(name);
    jerry_value_t fn = jerry_create_external_function(handler);
    jerry_release_value(jerry_set_property(target, key, fn));
    jerry_release_value(fn);
    jerry_release_value(key);
}
} // namespace

void ReportJsError(uint32_t value, const char *where)
{
    if (!jerry_value_is_error(value)) {
        return;
    }
    jerry_value_t inner = jerry_get_value_from_error(value, false);
    std::string text = std::string(where) + ": " + ToString(inner);
    jerry_value_t key = FromString("stack");
    if (jerry_value_is_object(inner)) {
        jerry_value_t stack = jerry_get_property(inner, key);
        if (jerry_value_is_array(stack)) {
            for (uint32_t i = 0; i < jerry_get_array_length(stack); i++) {
                jerry_value_t line = jerry_get_property_by_index(stack, i);
                text += "\n    at " + ToString(line);
                jerry_release_value(line);
            }
        }
        jerry_release_value(stack);
    }
    jerry_release_value(key);
    jerry_release_value(inner);
    cJSON *m = cJSON_CreateObject();
    cJSON_AddStringToObject(m, "t", "log");
    cJSON_AddStringToObject(m, "level", "error");
    cJSON_AddStringToObject(m, "text", text.c_str());
    Ipc::Get().Send(m);
}

std::string EvalJs(const char *code)
{
    jerry_value_t value = jerry_eval(reinterpret_cast<const jerry_char_t *>(code), strlen(code), JERRY_PARSE_NO_OPTS);
    std::string text;
    if (jerry_value_is_error(value)) {
        ReportJsError(value, "eval");
    } else {
        jerry_value_t json = jerry_value_is_object(value) && !jerry_value_is_function(value)
                                 ? jerry_json_stringify(value) : jerry_acquire_value(value);
        text = ToString(jerry_value_is_error(json) || jerry_value_is_undefined(json) ? value : json);
        jerry_release_value(json);
    }
    jerry_release_value(value);
    return text;
}

void InstallBridge()
{
    jerry_value_t global = jerry_get_global_object();
    jerry_value_t bridge = jerry_create_object();
    AddFunction(bridge, "call", Call);
    AddFunction(bridge, "callSync", CallSync);
    AddFunction(bridge, "toast", Toast);
    AddFunction(bridge, "dialog", Dialog);
    jerry_value_t key = FromString("__hwemu");
    jerry_release_value(jerry_set_property(global, key, bridge));
    jerry_release_value(key);
    jerry_release_value(bridge);
    jerry_release_value(global);

    const std::string &code = Config().prelude;
    if (!code.empty()) {
        jerry_value_t r = jerry_eval(reinterpret_cast<const jerry_char_t *>(code.data()), code.size(),
                                     JERRY_PARSE_NO_OPTS);
        ReportJsError(r, "prelude");
        jerry_release_value(r);
    }
}

void DispatchToJs(const char *kind, int id, const char *json)
{
    jerry_value_t global = jerry_get_global_object();
    jerry_value_t key = FromString("__hwemuDispatch");
    jerry_value_t fn = jerry_get_property(global, key);
    if (jerry_value_is_function(fn)) {
        jerry_value_t args[3] = {FromString(kind), jerry_create_number(id), FromString(json)};
        jerry_value_t r = jerry_call_function(fn, global, args, 3);
        ReportJsError(r, "callback");
        jerry_release_value(r);
        for (jerry_value_t a : args) {
            jerry_release_value(a);
        }
    }
    jerry_release_value(fn);
    jerry_release_value(key);
    jerry_release_value(global);
}
} // namespace hwemu
