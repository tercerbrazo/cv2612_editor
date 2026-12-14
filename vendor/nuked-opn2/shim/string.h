/* Freestanding stand-in for <string.h>: ym3438.c only needs memset. */
#pragma once
#include <stddef.h>
void *memset(void *dst, int c, size_t n);
