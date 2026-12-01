// Stand-in for HAL's hal.h, which psl.h includes: halSynteny's chaining code
// needs only this one type from HAL (api/inc/halDefs.h).
#ifndef HAL_H
#define HAL_H
#include <cstdint>
typedef uint64_t hal_size_t;
#endif
