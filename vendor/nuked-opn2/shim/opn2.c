/* The editor's entry points into Nuked OPN2 (built to WebAssembly by scripts/build-opn2.sh). */
#include <string.h>
#include "../ym3438.h"

#define CLOCKS_PER_SAMPLE 24 /* chip clock / 144, Nuked clocks at chip clock / 6 */
#define WRITE_CLOCKS 32      /* the chip's write busy time, in Nuked clocks */
#define BUFFER_FRAMES 8192

static ym3438_t chip;
static Bit16s out[BUFFER_FRAMES];

#ifdef __wasm__
void *memset(void *dst, int c, size_t n) {
    unsigned char *p = dst;
    while (n--) *p++ = (unsigned char)c;
    return dst;
}
#endif

static void idle(int clocks) {
    Bit16s b[2];
    while (clocks--) OPN2_Clock(&chip, b);
}

void opn2_reset(void) {
    OPN2_SetChipType(ym3438_mode_ym2612);
    OPN2_Reset(&chip);
}

void opn2_write(int port, int reg, int val) {
    OPN2_Write(&chip, (Bit32u)(port * 2), (Bit8u)reg);
    idle(WRITE_CLOCKS);
    OPN2_Write(&chip, (Bit32u)(port * 2 + 1), (Bit8u)val);
    idle(WRITE_CLOCKS);
}

Bit16s *opn2_buffer(void) { return out; }
int opn2_buffer_frames(void) { return BUFFER_FRAMES; }

/* Left output, one sample per CLOCKS_PER_SAMPLE clocks, into opn2_buffer(). */
void opn2_render(int frames) {
    if (frames > BUFFER_FRAMES) frames = BUFFER_FRAMES;
    for (int i = 0; i < frames; i++) {
        int acc = 0;
        for (int c = 0; c < CLOCKS_PER_SAMPLE; c++) {
            Bit16s b[2];
            OPN2_Clock(&chip, b);
            acc += b[0];
        }
        out[i] = (Bit16s)acc;
    }
}
