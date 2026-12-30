// Interfejs komunikacji zegarek <-> aplikacja na telefonie, realizowany przez hosta emulatora.
#ifndef HWEMU_ABILITY_KIT_H
#define HWEMU_ABILITY_KIT_H
#include <cstdint>
typedef int32_t (*SuccessCallback)(const void *data);
typedef int32_t (*FailCallback)(const void *data, uint16_t dataLength, uint16_t errorCode);
namespace OHOS {
struct FeatureAbilityDataInfo {
    char *bundleName { nullptr };
    void *message { nullptr };
    uint32_t messageLength { 0 };
    char *abilityName { nullptr };
    char *deviceID { nullptr };
};
class AbilityKit {
public:
    static int32_t RegisterReceiver(const char *bundleName, SuccessCallback success, FailCallback fail,
                                    uint32_t successFunc, uint32_t failFunc, uint32_t context);
    static int32_t UnregisterReceiver(const char *bundleName);
    static int32_t SendMsgToPeerApp(bool isLocalMsg, const char *callingPkgName, const char *calledPkgName,
                                    const uint8_t *msgBody, uint32_t length, uint32_t successFunc, uint32_t failFunc,
                                    uint32_t context);
    static int32_t DetectPhoneApp(const char *callingPkgName, const char *calledPkgName, uint32_t successFunc,
                                  uint32_t failFunc, uint32_t context);
    static int32_t DetectResourceRelease();
    static int32_t SendMsgResourceRelease();
};
} // namespace OHOS
#endif
