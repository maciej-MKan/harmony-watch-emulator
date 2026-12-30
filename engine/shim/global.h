#ifndef HWEMU_GLOBAL_H
#define HWEMU_GLOBAL_H
#include <stdint.h>
#define MAX_LANGUAGE_LENGTH 4
#define MAX_REGION_LENGTH 4
#ifdef __cplusplus
extern "C" {
#endif
void GLOBAL_ConfigLanguage(const char *appLanguage);
int32_t GLOBAL_GetLanguage(char *language, uint8_t len);
int32_t GLOBAL_GetRegion(char *region, uint8_t len);
#ifdef __cplusplus
}
#endif
#endif
