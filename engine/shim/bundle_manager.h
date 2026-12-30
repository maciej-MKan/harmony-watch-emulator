#ifndef HWEMU_BUNDLE_MANAGER_H
#define HWEMU_BUNDLE_MANAGER_H
#include <cstdint>
struct BundleInfo {
    int32_t compatibleApi;
    int32_t targetApi;
};
uint8_t GetBundleInfo(const char *bundleName, int32_t flags, BundleInfo *bundleInfo);
#endif
