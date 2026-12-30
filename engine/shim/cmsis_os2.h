// Emulator prowadzi całą aplikację w jednym wątku, więc blokady jądra są puste.
#ifndef HWEMU_CMSIS_OS2_H
#define HWEMU_CMSIS_OS2_H
#include <cstdint>
#include <unistd.h>
#define osWaitForever 0xFFFFFFFFU
#define osNoWait 0U
inline int32_t osKernelLock() { return 0; }
inline int32_t osKernelUnlock() { return 0; }
inline int osDelay(uint32_t) { return 0; }
#endif
