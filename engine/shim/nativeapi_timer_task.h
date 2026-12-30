#ifndef HWEMU_TIMER_TASK_H
#define HWEMU_TIMER_TASK_H
#include <stdbool.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef void *timerHandle_t;
int InitTimerTask(void);
int StartTimerTask(bool isPeriodic, const unsigned int delay, void *userCallback, void *userContext,
                   timerHandle_t *timerHandle);
int StopTimerTask(const timerHandle_t timerHandle);
#ifdef __cplusplus
}
#endif
#endif
