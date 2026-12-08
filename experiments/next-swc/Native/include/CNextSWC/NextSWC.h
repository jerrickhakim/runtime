#ifndef NEXT_SWC_H
#define NEXT_SWC_H
#include <stddef.h>
#include <stdint.h>
// UTF-8 source and options JSON; response is SWC result JSON or {error}.
// Input is borrowed for the call. Free the returned string exactly once.
char *next_swc_transform(const uint8_t *input, size_t length, const uint8_t *options, size_t options_length);
void next_swc_free(char *output);
#endif
