// Test only: render the original uncompressed SNDH with unpatched PSG play.
// Outputs native-endian signed 16-bit stereo at 44100 Hz (little-endian hosts).
#include <stdio.h>
#include <stdlib.h>
#include <inttypes.h>
#include "internal/psgplay.h"
#include "atari/psg.h"
#include "atari/trace.h"
#include "psgplay/psgplay.h"
#include "psgplay/stereo.h"

static uint64_t init_cycle;
static void observe_init(uint32_t pc, void *arg) {
	struct psgplay *pp = arg;
	if (pc == MACHINE_PROGRAM && !init_cycle)
		init_cycle = machine_cycle(&pp->machine);
}

int main(int argc, char **argv) {
	if (argc != 4 && argc != 5) return 1;
	FILE *in = fopen(argv[1], "rb");
	if (!in || fseek(in, 0, SEEK_END)) return 2;
	long size = ftell(in);
	if (size < 20 || size > 4*1024*1024) return 3;
	rewind(in);
	void *data = malloc(size);
	if (!data || fread(data, 1, size, in) != (size_t)size) return 4;
	fclose(in);
	struct psgplay *pp = psgplay_init(data, size, atoi(argv[2]), 44100);
	if (!pp) return 5;
	struct trace_mode trace = { .m = TRACE_DEVICE_PSG };
	if (argc == 5) {
		trace.file = fopen(argv[4], "w");
		if (!trace.file) return 7;
		pp->machine.trace = &trace;
		psgplay_instruction_callback(pp, observe_init, pp);
	}
	for (int left = atoi(argv[3]); left > 0;) {
		struct psgplay_stereo buf[4096];
		int n = left < 4096 ? left : 4096;
		if (psgplay_read_stereo(pp, buf, n) != n ||
		    fwrite(buf, sizeof(*buf), n, stdout) != (size_t)n) return 6;
		left -= n;
	}
	if (trace.file) {
		// Native PCM skips digital samples before record.play (PSG clock / 8).
		fprintf(trace.file, "origin %" PRIu64 " offset %.9f\n", init_cycle,
			pp->record.play * 8.0 / PSG_FREQUENCY - (double)init_cycle / CPU_FREQUENCY);
		if (fclose(trace.file)) return 8;
	}
	psgplay_free(pp);
	free(data);
	return 0;
}
