// Rust's standard library uses these for thread-local values, and the SDK that Ruby is built with lacks them.
// There is one thread and it never ends, so the destructors never run.
#include <errno.h>

#define KEYS 128

static const void *values[KEYS];
static unsigned used;

int pthread_key_create(unsigned *key, void (*destructor)(void *)) {
  if (used == KEYS) return EAGAIN;
  *key = used++;
  return 0;
}

int pthread_key_delete(unsigned key) { return 0; }

int pthread_setspecific(unsigned key, const void *value) {
  if (key >= KEYS) return EINVAL;
  values[key] = value;
  return 0;
}

void *pthread_getspecific(unsigned key) { return key < KEYS ? (void *)values[key] : 0; }
