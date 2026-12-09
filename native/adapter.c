// SPDX-License-Identifier: GPL-2.0-only
// One isolated machine per conversion. No audio mixing or host audio clock.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include "atari/cpu.h"
#include "atari/machine.h"
#include "atari/psg.h"
#include "toslibc/unicode/atari.h"

#define EXPORT EMSCRIPTEN_KEEPALIVE
static struct machine st;
static struct {
	uint64_t origin, limit, frame_end, last_play;
	uint32_t frames, goal, return_pc, fault_pc;
	uint32_t play_sp, play_return;
	uint64_t play_started;
	int initialized, dma, error;
} song;

// Three u32s per event: absolute relative-to-init cycle (lo/hi), reg:value.
static uint32_t events[8192][3];
static unsigned count;

void capture_write(uint64_t cycle, uint8_t reg, uint8_t value)
{
	uint64_t tick = song.origin ? cycle - song.origin : 0;
	if (tick >= song.limit || song.frame_end)
		return;
	if (count >= sizeof(events)/sizeof(events[0])) {
		song.error = -1;
		return;
	}
	events[count][0] = tick;
	events[count][1] = tick >> 32;
	events[count++][2] = (reg << 8) | value;
}

void capture_dma(uint64_t cycle)
{
	if (!song.frame_end && song.origin && cycle - song.origin < song.limit)
		song.dma = 1;
}

static uint32_t longword(uint32_t address)
{
	if (address > MACHINE_RAM_SIZE - 4)
		return 0;
	const uint8_t *p = st.ram.u8 + address;
	return ((uint32_t)p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3];
}

static void instruction(uint32_t pc, void *unused)
{
	if (pc == MACHINE_PROGRAM && !song.origin) {
		song.origin = machine_cycle(&st);
		song.return_pc = longword(m68k_get_reg(&st.cpu.m68k, NULL, M68K_REG_SP));
		song.fault_pc = longword(4 * 4); // ROM default exception handler
	} else if (song.return_pc && pc == song.return_pc) {
		song.initialized = 1;
		song.return_pc = 0;
	} else if (song.play_return && pc == song.play_return &&
	           m68k_get_reg(&st.cpu.m68k, NULL, M68K_REG_SP) == song.play_sp + 4) {
		song.play_return = 0;
	} else if (pc == MACHINE_PROGRAM + 8 && song.initialized && !song.frame_end) {
		const uint64_t tick = machine_cycle(&st) - song.origin;
		if (tick >= song.limit) return;
		song.last_play = tick;
		if (song.goal && song.frames == song.goal && !song.frame_end)
			song.frame_end = tick;
		else if (!song.play_return) {
			song.play_sp = m68k_get_reg(&st.cpu.m68k, NULL, M68K_REG_SP);
			song.play_return = longword(song.play_sp);
			song.play_started = tick;
		}
		song.frames++;
	} else if (song.fault_pc && pc == song.fault_pc) {
		song.error = -2;
	}
}

static void ignore_marker(uint64_t cycle, void *arg) { }

EXPORT int begin(const void *p, size_t n, int track, int timer, double ticks, unsigned frames)
{
	if (n < 20 || n > MACHINE_RAM_SIZE - MACHINE_PROGRAM - 65536 ||
	    memcmp((const uint8_t *)p + 12, "SNDH", 4) || track < 1 || track > 99 ||
	    !(ticks >= 1 && ticks <= 1800.0 * CPU_FREQUENCY))
		return 0;
	memset(&st, 0, sizeof(st));
	memset(&song, 0, sizeof(song));
	song.limit = (uint64_t)ticks;
	song.goal = frames;
	count = 0;
	const struct machine_registers regs = {.d = { n, track, timer }, .a = { MACHINE_PROGRAM }};
	const struct machine_ports ports = {.record_sample = ignore_marker};
	atari_st_init(&st, p, n, MACHINE_PROGRAM, &regs, &ports);
	cpu_instruction_callback(&st, instruction, NULL);
	return 1;
}

EXPORT double position(void) {
	return song.origin ? (double)(st.cycle - song.origin) : 0;
}
EXPORT double endpoint(void) { return song.frame_end ? song.frame_end : song.limit; }
EXPORT unsigned calls(void) { return song.frames; }
EXPORT unsigned dma(void) { return song.dma; }
EXPORT uint32_t *event_data(void) { return &events[0][0]; }
EXPORT unsigned event_count(void) { return count; }
EXPORT unsigned cpu_hz(void) { return CPU_FREQUENCY; }
EXPORT unsigned psg_hz(void) { return PSG_FREQUENCY; }
EXPORT unsigned atari_char(unsigned c) { return charset_atari_st_to_utf32(c, NULL); }

// Bounded chunks also allow the caller to discard each consumed batch.
EXPORT int step(void)
{
	count = 0;
	uint64_t until = st.cycle + 50000;
	for (int i = 0; i < 100000 && st.cycle < until; i++) {
		atari_st_run(&st);
		if (song.error) return song.error;
		if (!song.initialized && st.cycle > CPU_FREQUENCY * 3u) return -3;
		// If the requested cut falls inside a PLAY, validate that this
		// invocation returns. The write and DMA hooks already gate the tail.
		if (!song.play_return && song.initialized &&
		    (song.frame_end || position() >= song.limit)) return 1;
		// No returning player tick, including drivers stuck in a handler.
		if (song.initialized && position() -
		    (song.play_return ? song.play_started : song.last_play) > CPU_FREQUENCY * 4u)
			return -4;
	}
	return st.cycle >= until ? 0 : -5;
}
