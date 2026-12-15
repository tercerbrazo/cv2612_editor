/* The editor's entry points into Nuked OPN2 (built to WebAssembly by scripts/build-opn2.sh). */
#include <string.h>
#include "../ym3438.h"

#define CLOCKS_PER_SAMPLE 24 /* chip clock / 144, Nuked clocks at chip clock / 6 */
#define WRITE_CLOCKS 32      /* the chip's write busy time, in Nuked clocks */
#define BUFFER_FRAMES 8192
#define QUEUE_LEN 4096

static ym3438_t chip;
static Bit16s out[BUFFER_FRAMES];
/* writes waiting for opn2_stream: (port << 16) | (reg << 8) | val */
static Bit32u queue[QUEUE_LEN];
static int q_head, q_tail, q_data, q_busy;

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
    q_head = q_tail = q_data = q_busy = 0;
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

/* Queues a write for opn2_stream; 0 when the queue is full (the write is not taken). */
int opn2_queue(int port, int reg, int val) {
    int next = (q_tail + 1) % QUEUE_LEN;
    if (next == q_head) return 0;
    queue[q_tail] = ((Bit32u)port << 16) | ((Bit32u)(reg & 0xff) << 8) | (Bit32u)(val & 0xff);
    q_tail = next;
    return 1;
}

int opn2_queued(void) { return (q_tail - q_head + QUEUE_LEN) % QUEUE_LEN; }

/* Envelope timer and its divider, (quotient << 12) | timer, to align a model with the chip. */
int opn2_eg_timer(void) { return (int)((chip.eg_quotient << 12) | chip.eg_timer); }

/* Attenuation the envelope generator feeds operator slot 0..23 (envelope + TL + AM), 0..1023. */
int opn2_eg_out(int slot) { return chip.eg_out[slot % 24]; }

/* Like opn2_render, but queued writes land between clocks with the chip's busy time, so no output is skipped. */
void opn2_stream(int frames) {
    if (frames > BUFFER_FRAMES) frames = BUFFER_FRAMES;
    for (int i = 0; i < frames; i++) {
        int acc = 0;
        for (int c = 0; c < CLOCKS_PER_SAMPLE; c++) {
            Bit16s b[2];
            if (q_busy) q_busy--;
            else if (q_head != q_tail) {
                Bit32u w = queue[q_head];
                Bit32u port = (w >> 16) * 2;
                if (!q_data) OPN2_Write(&chip, port, (Bit8u)(w >> 8));
                else {
                    OPN2_Write(&chip, port + 1, (Bit8u)w);
                    q_head = (q_head + 1) % QUEUE_LEN;
                }
                q_data ^= 1;
                q_busy = WRITE_CLOCKS;
            }
            OPN2_Clock(&chip, b);
            acc += b[0];
        }
        out[i] = (Bit16s)acc;
    }
}
