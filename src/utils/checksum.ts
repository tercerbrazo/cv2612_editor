import { encodeChannel } from './channelBytes.ts'
import {
  CHANNELS_COUNT,
  CRC32_POLY,
  LFO_ENABLE,
  PARAM_BYTES,
  PATCHES_COUNT,
  SETTINGS_TAIL_LFO_SYNC,
  SETTINGS_TAIL_RESTRIKE,
} from './fwProtocol.gen.ts'
import { MAX_VOICES } from './playModes.gen.ts'

/*
This util calculates the checksum of the module state, to be sent to the module

The checksum is a CRC32 of the whole module state, but we first need to layout
the module state in a linear array of bytes matching the module layout.

The module layout is as follows (hashed in this order):
 * scenes (4)
 * bindings (3)
 * settings (1)
  
Settings layout: (settings_t)
=============================

typedef struct {
  play_mode_t play_mode;
  midi_channel_t midi_recv_channel;
  uint8_t transpose;
  uint8_t tuning;
  uint8_t led_brightness;
  uint16_t sequence[6];
  uint8_t sequence_steps;
  uint8_t portamento;
  uint8_t pitch_bend_up;
  uint8_t pitch_bend_down;
  uint8_t velocity_sensitivity;
  modulation_mode_t modulation_mode_x;
  modulation_mode_t modulation_mode_y;
  modulation_mode_t modulation_mode_z;
  uint8_t quantize_cv;
  uint8_t spread : 5;   // the last byte: hashed only when non-zero
  uint8_t lfo_sync : 1;
  uint8_t restrike : 1;
  uint8_t : 1;
} settings_t; // 27 bytes (avr packs everything byte-aligned)


Bindings layout: (ch_bitmask_t)
===============================
typedef struct {
  uint8_t AR : 1;
  uint8_t D1R : 1;
  uint8_t D1L : 1;
  uint8_t D2R : 1;
  uint8_t TL : 1;
  uint8_t RR : 1;
  uint8_t DT1 : 1;
  uint8_t MUL : 1;
} op_bitmask_t;

typedef struct {
  uint8_t LFO : 1;
  uint8_t FB : 1;
  uint8_t ALG : 1;
  uint8_t AMS : 1;
  uint8_t FMS : 1;
  uint8_t __ALIGN : 3;
  op_bitmask_t ops[4];
} ch_bitmask_t;

Scene layout: (scene_t)
========================
typedef union {
  uint8_t REG;
  struct {
    uint8_t MUL : 4;
    uint8_t DT1 : 3;
  } bits;
} op_dt1_mul_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t TL : 7;
  } bits;
} op_tl_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t AR : 5;
    uint8_t RESERVED : 1;
    uint8_t RS : 2;
  } bits;
} op_rs_ar_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t D1R : 5;
    uint8_t RESERVED : 2;
    uint8_t AM : 1;
  } bits;
} op_am_d1r_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t D2R : 5;
  } bits;
} op_d2r_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t RR : 4;
    uint8_t D1L : 4;
  } bits;
} op_d1l_rr_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t SSG_EG : 4;
  } bits;
} op_ssg_eg_t;

typedef struct {
  op_dt1_mul_t DT1_MUL;
  op_tl_t TL;
  op_rs_ar_t RS_AR;
  op_am_d1r_t AM_D1R;
  op_d2r_t D2R;
  op_d1l_rr_t D1L_RR;
} operator_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t ALG : 3;
    uint8_t FB : 3;
  } bits;
} ch_fb_alg_t;

typedef union {
  uint8_t REG;
  struct {
    uint8_t FMS : 3;
    uint8_t RESERVED : 1;
    uint8_t AMS : 2;
    uint8_t LR : 2;
  } bits;
} ch_lr_ams_fms_t;

typedef struct {
  ch_fb_alg_t FB_ALG;
  ch_lr_ams_fms_t LR_AMS_FMS;
  operator_t operators[4]; // 6*4 bytes
} channel_t;               // 26 bytes

typedef union {
  uint8_t REG;
  struct {
    uint8_t LFO_F : 3;
    uint8_t LFO_E : 1;
  } bits;
} lfo_t;

typedef struct {
  lfo_t LFO;
  channel_t channels[6]; // 26*6 bytes
} scene_t;               // 157 bytes


*/

// defined as cpp implementation
const crc32_push = (crc: number, data: ArrayLike<number>) => {
  for (let i = 0; i < data.length; ++i) {
    crc ^= data[i] << 24

    for (let bit = 0; bit < 8; ++bit) {
      if (crc & 0x80000000) {
        crc = (crc << 1) ^ CRC32_POLY
      } else {
        crc <<= 1
      }
    }

    crc >>>= 0 // force unsigned 32-bit
  }

  // force unsigned 32-bit
  return crc >>> 0
}

// the bytes the module hashes, in its memory order: what a synced module holds
const moduleStateBytes = (state: State): number[] => {
  // scenes + bindings + settings
  const data: number[] = []

  // SCENES
  // =======
  for (let sid = 0; sid < PATCHES_COUNT; sid++) {
    const scene = state.patches[state.pid].scenes[sid]
    // lfo_t
    data.push(scene.lfo === 0 ? 0 : scene.lfo | LFO_ENABLE)

    for (let cid = 0; cid < CHANNELS_COUNT; cid++)
      data.push(
        ...encodeChannel(
          scene.channels[cid],
          state.patches[state.pid].routing[cid],
        ),
      )
  }

  // BINDINGS
  // ========
  state.bindings.forEach((bindings) => {
    const mask = new Array(PARAM_BYTES).fill(0)
    for (const bi of bindings) {
      const byteIndex = bi >> 3
      const bitPos = bi & 7
      mask[byteIndex] |= 1 << bitPos
    }
    // append it to the existing data
    data.push(...mask)
  })

  // SETTINGS
  // ========
  const settings = state.settings

  data.push(settings.pm) // play mode
  data.push(settings.rc) // midi recv channel
  data.push(settings.tr) // transpose
  data.push(settings.tu) // tuning
  data.push(settings.lb) // led brightness

  // sequence
  for (let i = 0; i < MAX_VOICES; i++) {
    const seq = state.settings.sequence[i]
    // Convert 16-bit array into a number using reduce
    const value = seq.reduce((acc, bit, j) => acc | ((bit ? 1 : 0) << j), 0)
    // Split into two uint8_t
    const lower = value & 0xff
    const upper = (value >> 8) & 0xff
    data.push(lower)
    data.push(upper)
  }
  data.push(settings.stp) // seq steps
  data.push(settings.portamento) // portamento
  data.push(settings.pbu) // pitch_bend_up;
  data.push(settings.pbd) // pitch_bend_down;
  data.push(settings.vs) // velocity_sensitivity;
  data.push(settings.mmx) // modulation mode x
  data.push(settings.mmy) // modulation mode y
  data.push(settings.mmz) // modulation mode z

  // Completes settings_t at 26 bytes. The firmware used to checksum
  // `sizeof(settings) - 1` to match an editor that had no quantize field;
  // both sides dropped that exclusion in the scales release, so a module on
  // older firmware hashes 25 bytes and will mismatch until reflashed.
  data.push(settings.qz) // quantize_cv
  // the firmware's settings_crc_bytes(): a zero last byte hashes as a module without it
  const tail =
    settings.sp |
    (settings.lfs ? SETTINGS_TAIL_LFO_SYNC : 0) |
    (settings.rstk ? SETTINGS_TAIL_RESTRIKE : 0)
  if (tail) data.push(tail)
  return data
}

const calculate_crc32 = (state: State) => crc32_push(0, moduleStateBytes(state))

export { calculate_crc32, crc32_push, moduleStateBytes }
