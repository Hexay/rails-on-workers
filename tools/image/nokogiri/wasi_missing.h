// WASI cannot duplicate file descriptors. libxml2 only does so to parse from one, which nokogiri never asks for.
#pragma once
#include <errno.h>
static inline int dup(int fd) {
  (void)fd;
  errno = ENOTSUP;
  return -1;
}
