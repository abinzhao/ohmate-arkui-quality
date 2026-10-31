#include <stdio.h>
#include <unistd.h>

int main(void) {
    const long ticks = sysconf(_SC_CLK_TCK);
    if (ticks <= 0) return 1;
    printf("%ld\n", ticks);
    return 0;
}
