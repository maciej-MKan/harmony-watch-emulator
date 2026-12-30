// Minimalny zamiennik nagłówka HiLog: logi silnika idą na stderr przez ace_log.cpp.
#ifndef HWEMU_HILOG_LOG_H
#define HWEMU_HILOG_LOG_H
#include <cstdio>
#define HWEMU_NOLOG(...) ((void)0)
#define HILOG_MODULE_GRAPHIC 0
#ifndef HILOG_DEBUG
#define HILOG_DEBUG(...) HWEMU_NOLOG()
#define HILOG_INFO(...) HWEMU_NOLOG()
#define HILOG_WARN(...) HWEMU_NOLOG()
#define HILOG_ERROR(...) HWEMU_NOLOG()
#define HILOG_FATAL(...) HWEMU_NOLOG()
#endif
#endif
